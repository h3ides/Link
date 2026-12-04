// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title PayLink
/// @notice Merchant-issued payment requests with customer-authorized settlement.
contract PayLink is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum InvoiceStatus {
        None,
        Open,
        Paid,
        Cancelled
    }

    struct Invoice {
        address merchant;
        uint256 amount;
        uint256 expiry;
        bytes32 detailsHash;
        InvoiceStatus status;
    }

    struct PaymentAuthorization {
        address payer;
        bytes32 invoiceId;
        address merchant;
        address token;
        uint256 amount;
        uint256 nonce;
        uint256 deadline;
    }

    bytes32 public constant PAYMENT_TYPEHASH = keccak256(
        "Payment(address payer,bytes32 invoiceId,address merchant,address token,uint256 amount,uint256 nonce,uint256 deadline)"
    );

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    bytes32 private constant NAME_HASH = keccak256("PayLink");
    bytes32 private constant VERSION_HASH = keccak256("1");

    IERC20 public immutable paymentToken;

    // Merchant => invoice ID => invoice.
    mapping(address => mapping(bytes32 => Invoice)) private invoices;
    // Nonces
    mapping(address => uint256) public nonces;

    // --- EVENTS ---

    event InvoiceCreated(
        address indexed merchant, bytes32 indexed invoiceId, uint256 amount, uint256 expiry, bytes32 detailsHash
    );

    event InvoiceCancelled(address indexed merchant, bytes32 indexed invoiceId);

    event PaymentSettled(
        address indexed payer, address indexed merchant, bytes32 indexed invoiceId, uint256 amount, address relayer
    );

    // --- ERRORS ---

    error ZeroTokenAddress();
    error ZeroInvoiceId();
    error ZeroAmount();
    error InvalidExpiry();
    error InvoiceAlreadyExists();
    error InvoiceNotFound();
    error InvoiceNotOpen();
    error InvoiceExpired();
    error NotInvoiceMerchant();
    error ZeroPayer();
    error InvalidSigner();
    error AuthorizationExpired();
    error AuthorizationDeadlineAfterInvoiceExpiry();
    error InvalidPaymentToken();
    error InvoiceAmountMismatch();
    error InvalidNonce();

    // --- CONSTRUCTOR ---

    constructor(address tokenAddress) {
        if (tokenAddress == address(0)) {
            revert ZeroTokenAddress();
        }

        paymentToken = IERC20(tokenAddress);
    }

    // --- INVOICE REGISTRY ---

    /// @notice Creates a payment request.
    /// @dev The caller becomes the invoice merchant.
    function createInvoice(bytes32 invoiceId, uint256 amount, uint256 expiry, bytes32 detailsHash) external {
        if (invoiceId == bytes32(0)) {
            revert ZeroInvoiceId();
        }

        if (amount == 0) {
            revert ZeroAmount();
        }

        if (expiry <= block.timestamp) {
            revert InvalidExpiry();
        }

        Invoice storage invoice = invoices[msg.sender][invoiceId];

        if (invoice.status != InvoiceStatus.None) {
            revert InvoiceAlreadyExists();
        }

        invoice.merchant = msg.sender;
        invoice.amount = amount;
        invoice.expiry = expiry;
        invoice.detailsHash = detailsHash;
        invoice.status = InvoiceStatus.Open;

        emit InvoiceCreated(msg.sender, invoiceId, amount, expiry, detailsHash);
    }

    /// @notice Allows the issuing merchant to cancel an unpaid invoice.
    function cancelInvoice(bytes32 invoiceId) external {
        Invoice storage invoice = invoices[msg.sender][invoiceId];

        if (invoice.status == InvoiceStatus.None) {
            revert InvoiceNotFound();
        }

        if (invoice.status != InvoiceStatus.Open) {
            revert InvoiceNotOpen();
        }

        invoice.status = InvoiceStatus.Cancelled;

        emit InvoiceCancelled(msg.sender, invoiceId);
    }

    /// @notice Returns an invoice belonging to a particular merchant.
    function getInvoice(address merchant, bytes32 invoiceId) external view returns (Invoice memory) {
        Invoice memory invoice = invoices[merchant][invoiceId];

        if (invoice.status == InvoiceStatus.None) {
            revert InvoiceNotFound();
        }

        return invoice;
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    function _paymentDigest(PaymentAuthorization calldata auth) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                PAYMENT_TYPEHASH,
                auth.payer,
                auth.invoiceId,
                auth.merchant,
                auth.token,
                auth.amount,
                auth.nonce,
                auth.deadline
            )
        );

        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    function paymentDigest(PaymentAuthorization calldata auth) external view returns (bytes32) {
        return _paymentDigest(auth);
    }



    function verifySignature(PaymentAuthorization calldata auth, bytes calldata signature)
        external
        view
        returns (bool)
    {
        _verifySignature(auth, signature);
        return true;
    }

    function _verifySignature(PaymentAuthorization calldata auth, bytes calldata signature) internal view {
        if (auth.payer == address(0)) {
            revert ZeroPayer();
        }

        bytes32 digest = _paymentDigest(auth);

        address recoveredSigner = ECDSA.recover(digest, signature);

        if (recoveredSigner != auth.payer) {
            revert InvalidSigner();
        }
    }

    function _validatePaymentAuthorization(PaymentAuthorization calldata auth, bytes calldata signature) internal view {
        if (auth.payer == address(0)) {
            revert ZeroPayer();
        }

        Invoice storage invoice = invoices[auth.merchant][auth.invoiceId];

        if (invoice.merchant == address(0)) {
            revert InvoiceNotFound();
        }

        if (invoice.status != InvoiceStatus.Open) {
            revert InvoiceNotOpen();
        }

        if (invoice.expiry <= block.timestamp) {
            revert InvoiceExpired();
        }

        if (auth.deadline < block.timestamp) {
            revert AuthorizationExpired();
        }

        if (auth.deadline > invoice.expiry) {
            revert AuthorizationDeadlineAfterInvoiceExpiry();
        }

        if (auth.token != address(paymentToken)) {
            revert InvalidPaymentToken();
        }

        if (auth.amount != invoice.amount) {
            revert InvoiceAmountMismatch();
        }

        if (auth.nonce != nonces[auth.payer]) {
            revert InvalidNonce();
        }

        _verifySignature(auth, signature);
    }

    function validatePaymentAuthorization(PaymentAuthorization calldata auth, bytes calldata signature)
        external
        view
        returns (bool)
    {
        _validatePaymentAuthorization(auth, signature);
        return true;
    }

    function settlePayment(PaymentAuthorization calldata auth, bytes calldata signature) external nonReentrant {
        // 1. Validate against current on-chain state.
        _validatePaymentAuthorization(auth, signature);

        // 2. Consume the payer's sequential nonce.
        nonces[auth.payer]++;

        // 3. Mark the invoice as paid before the external token call.
        Invoice storage invoice = invoices[auth.merchant][auth.invoiceId];
        invoice.status = InvoiceStatus.Paid;

        // 4. Transfer tokens directly from payer to merchant.
        paymentToken.safeTransferFrom(auth.payer, auth.merchant, auth.amount);

        // 5. Record the successful settlement.
        emit PaymentSettled(auth.payer, auth.merchant, auth.invoiceId, auth.amount, msg.sender);
    }
}
