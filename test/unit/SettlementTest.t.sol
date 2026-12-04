// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayLink} from "../../src/PayLink.sol";
import {MockUSD} from "../../src/MockUSD.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

// Test-only interface: specifies the settlement API before
// implementing it in PayLink.
interface IPayLinkSettlement {
    function settlePayment(PayLink.PaymentAuthorization calldata auth, bytes calldata signature) external;
}

contract ReentrantERC20 is ERC20 {
    address public callbackTarget;
    bytes public callbackData;

    bool public attackEnabled;
    bool public reentryAttempted;
    bool public reentrySucceeded;

    bytes public reentryReturnData;

    constructor(address initialHolder, uint256 initialSupply) ERC20("Reentrant Token", "RNT") {
        _mint(initialHolder, initialSupply);
    }

    function armReentrancy(address target, bytes calldata data) external {
        callbackTarget = target;
        callbackData = data;
        attackEnabled = true;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (attackEnabled && !reentryAttempted) {
            reentryAttempted = true;

            (reentrySucceeded, reentryReturnData) = callbackTarget.call(callbackData);
        }

        return super.transferFrom(from, to, value);
    }
}

contract SettlementTest is Test {
    PayLink internal payLink;
    MockUSD internal mockUSD;

    uint256 internal constant PAYER_PRIVATE_KEY = 0xA11CE;
    uint256 internal constant PAYMENT_AMOUNT = 25e6;

    address internal payer;
    address internal merchant;
    address internal relayer;

    bytes32 internal invoiceId = keccak256("INVOICE-001");
    bytes32 internal secondInvoiceId = keccak256("INVOICE-002");

    event PaymentSettled(
        address indexed payer, address indexed merchant, bytes32 indexed invoiceId, uint256 amount, address relayer
    );

    function setUp() public {
        mockUSD = new MockUSD(1_000_000e6);
        payLink = new PayLink(address(mockUSD));

        payer = vm.addr(PAYER_PRIVATE_KEY);
        merchant = makeAddr("merchant");
        relayer = makeAddr("relayer");

        vm.prank(merchant);
        payLink.createInvoice(invoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("Payment for services"));

        // Give the payer tokens. Approval is handled separately
        // in each test so we can test allowance failures.
        mockUSD.transfer(payer, 100e6);
    }

    function _authorization() internal view returns (PayLink.PaymentAuthorization memory auth) {
        auth = PayLink.PaymentAuthorization({
            payer: payer,
            invoiceId: invoiceId,
            merchant: merchant,
            token: address(mockUSD),
            amount: PAYMENT_AMOUNT,
            nonce: payLink.nonces(payer),
            deadline: block.timestamp + 1 hours
        });
    }

    function _signAuthorization(PayLink.PaymentAuthorization memory auth) internal view returns (bytes memory) {
        return _signAuthorizationWithKey(auth, PAYER_PRIVATE_KEY);
    }

    function _signAuthorizationWithKey(PayLink.PaymentAuthorization memory auth, uint256 privateKey)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, digest);

        return abi.encodePacked(r, s, v);
    }

    function _approvePayLink() internal {
        vm.prank(payer);
        mockUSD.approve(address(payLink), PAYMENT_AMOUNT);
    }

    function _settle(PayLink.PaymentAuthorization memory auth, bytes memory signature) internal {
        vm.prank(relayer);
        IPayLinkSettlement(address(payLink)).settlePayment(auth, signature);
    }

    // --------------------------------------------------
    // SUCCESSFUL SETTLEMENT
    // --------------------------------------------------

    function testSuccessfulSettlementTransfersExactAmount() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        uint256 payerBalanceBefore = mockUSD.balanceOf(payer);
        uint256 merchantBalanceBefore = mockUSD.balanceOf(merchant);

        _settle(auth, signature);

        assertEq(mockUSD.balanceOf(payer), payerBalanceBefore - PAYMENT_AMOUNT);

        assertEq(mockUSD.balanceOf(merchant), merchantBalanceBefore + PAYMENT_AMOUNT);
    }

    function testSuccessfulSettlementMarksInvoicePaid() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        _settle(auth, signature);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchant, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Paid));
    }

    function testSuccessfulSettlementConsumesExactlyOneNonce() public {
        _approvePayLink();

        assertEq(payLink.nonces(payer), 0);

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 1);
    }

    // --------------------------------------------------
    // SINGLE-PAYMENT-PER-INVOICE
    // --------------------------------------------------

    function testPaidInvoiceCannotBePaidAgain() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory firstAuth = _authorization();

        bytes memory firstSignature = _signAuthorization(firstAuth);

        _settle(firstAuth, firstSignature);

        // The payer now has nonce 1, so create a fresh
        // authorization for the same invoice.
        PayLink.PaymentAuthorization memory secondAuth = _authorization();

        bytes memory secondSignature = _signAuthorization(secondAuth);

        vm.expectRevert(PayLink.InvoiceNotOpen.selector);

        _settle(secondAuth, secondSignature);

        assertEq(payLink.nonces(payer), 1);
    }

    // --------------------------------------------------
    // REPLAY PROTECTION
    // --------------------------------------------------

    function testOldAuthorizationCannotBeReusedForAnotherInvoice() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory firstAuth = _authorization();

        bytes memory firstSignature = _signAuthorization(firstAuth);

        _settle(firstAuth, firstSignature);

        // Create a second open invoice for the same merchant.
        vm.prank(merchant);
        payLink.createInvoice(secondInvoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("Second payment"));

        // Change the invoice ID but retain the old signature
        // and old nonce. The current nonce is now 1.
        PayLink.PaymentAuthorization memory replayAuth = firstAuth;

        replayAuth.invoiceId = secondInvoiceId;

        vm.expectRevert(PayLink.InvalidNonce.selector);

        _settle(replayAuth, firstSignature);

        PayLink.Invoice memory secondInvoice = payLink.getInvoice(merchant, secondInvoiceId);

        assertEq(uint256(secondInvoice.status), uint256(PayLink.InvoiceStatus.Open));

        assertEq(payLink.nonces(payer), 1);
    }

    // --------------------------------------------------
    // FAILED TRANSFER ATOMICITY
    // --------------------------------------------------

    function testInsufficientAllowanceRevertsWithoutStateChanges() public {
        // Deliberately do not approve PayLink.
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        uint256 payerBalanceBefore = mockUSD.balanceOf(payer);
        uint256 merchantBalanceBefore = mockUSD.balanceOf(merchant);

        vm.expectRevert();

        _settle(auth, signature);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchant, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Open));

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(payer), payerBalanceBefore);
        assertEq(mockUSD.balanceOf(merchant), merchantBalanceBefore);
    }

    function testInsufficientBalanceRevertsWithoutStateChanges() public {
        _approvePayLink();

        // Remove the payer's tokens after approval.
        vm.prank(payer);
        mockUSD.transfer(makeAddr("recipient"), 100e6);

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        vm.expectRevert();

        _settle(auth, signature);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchant, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Open));

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    // --------------------------------------------------
    // INVALID SIGNER
    // --------------------------------------------------

    function testSettlementRejectsWrongSigner() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, digest);

        bytes memory wrongSignature = abi.encodePacked(r, s, v);

        vm.expectRevert(PayLink.InvalidSigner.selector);

        _settle(auth, wrongSignature);

        assertEq(payLink.nonces(payer), 0);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchant, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Open));
    }

    function testSettlementEmitsCorrectEvent() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        vm.expectEmit(true, true, true, true, address(payLink));

        emit PaymentSettled(payer, merchant, invoiceId, PAYMENT_AMOUNT, relayer);

        _settle(auth, signature);
    }

    function testCancelledInvoiceCannotBeSettled() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        vm.prank(merchant);
        payLink.cancelInvoice(invoiceId);

        vm.expectRevert(PayLink.InvoiceNotOpen.selector);

        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    function testExpiredAuthorizationCannotBeSettled() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        vm.warp(auth.deadline + 1);

        vm.expectRevert(PayLink.AuthorizationExpired.selector);

        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    function testExpiredInvoiceCannotBeSettled() public {
        _approvePayLink();

        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchant, invoiceId);

        vm.warp(invoice.expiry);

        vm.expectRevert(PayLink.InvoiceExpired.selector);

        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    function testNoncesAreIsolatedBetweenPayers() public {
        uint256 secondPayerPrivateKey = 0xB0B;
        address secondPayer = vm.addr(secondPayerPrivateKey);

        // Merchant creates a second, independent invoice.
        vm.prank(merchant);
        payLink.createInvoice(
            secondInvoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("second invoice details")
        );

        // Fund and approve the second payer.
        mockUSD.transfer(secondPayer, 100e6);

        vm.prank(secondPayer);
        mockUSD.approve(address(payLink), PAYMENT_AMOUNT);

        // Both payers begin with nonce zero.
        assertEq(payLink.nonces(payer), 0);
        assertEq(payLink.nonces(secondPayer), 0);

        // First payer settles the original invoice.
        _approvePayLink();
        PayLink.PaymentAuthorization memory firstAuth = _authorization();

        bytes memory firstSignature = _signAuthorization(firstAuth);

        _settle(firstAuth, firstSignature);

        // First payer's nonce increments; second payer's does not.
        assertEq(payLink.nonces(payer), 1);
        assertEq(payLink.nonces(secondPayer), 0);

        // Second payer independently authorizes the second invoice.
        PayLink.PaymentAuthorization memory secondAuth = PayLink.PaymentAuthorization({
            payer: secondPayer,
            invoiceId: secondInvoiceId,
            merchant: merchant,
            token: address(mockUSD),
            amount: PAYMENT_AMOUNT,
            nonce: payLink.nonces(secondPayer),
            deadline: block.timestamp + 1 hours
        });

        bytes memory secondSignature = _signAuthorizationWithKey(secondAuth, secondPayerPrivateKey);

        _settle(secondAuth, secondSignature);

        assertEq(payLink.nonces(payer), 1);
        assertEq(payLink.nonces(secondPayer), 1);

        assertEq(mockUSD.balanceOf(merchant), 2 * PAYMENT_AMOUNT);
    }

    function testNonceSequenceIsSharedAcrossInvoices() public {
        vm.prank(merchant);
        payLink.createInvoice(
            secondInvoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("second invoice details")
        );

        // Approve enough for both payments.
        vm.prank(payer);
        mockUSD.approve(address(payLink), 2 * PAYMENT_AMOUNT);

        // Authorize invoice A with nonce 0.
        PayLink.PaymentAuthorization memory firstAuth = _authorization();
        bytes memory firstSignature = _signAuthorization(firstAuth);

        // Authorize invoice B with nonce 1.
        PayLink.PaymentAuthorization memory secondAuth = PayLink.PaymentAuthorization({
            payer: payer,
            invoiceId: secondInvoiceId,
            merchant: merchant,
            token: address(mockUSD),
            amount: PAYMENT_AMOUNT,
            nonce: 1,
            deadline: block.timestamp + 1 hours
        });

        bytes memory secondSignature = _signAuthorization(secondAuth);

        // B must fail because the current nonce is still zero.
        vm.expectRevert(PayLink.InvalidNonce.selector);
        _settle(secondAuth, secondSignature);

        assertEq(payLink.nonces(payer), 0);

        // A succeeds and consumes nonce zero.
        _settle(firstAuth, firstSignature);
        assertEq(payLink.nonces(payer), 1);

        // B now succeeds using nonce one.
        _settle(secondAuth, secondSignature);
        assertEq(payLink.nonces(payer), 2);

        assertEq(mockUSD.balanceOf(merchant), 2 * PAYMENT_AMOUNT);
    }

    function testMaliciousTokenCannotReenterSettlement() public {
        // Deploy a separate malicious token and PayLink instance.
        ReentrantERC20 maliciousToken = new ReentrantERC20(payer, 100e6);

        PayLink maliciousPayLink = new PayLink(address(maliciousToken));

        // Create an invoice against this PayLink instance.
        vm.prank(merchant);
        maliciousPayLink.createInvoice(
            invoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("Reentrancy test invoice")
        );

        // Payer approves the new PayLink instance.
        vm.prank(payer);
        maliciousToken.approve(address(maliciousPayLink), PAYMENT_AMOUNT);

        // Construct the authorization.
        PayLink.PaymentAuthorization memory auth = PayLink.PaymentAuthorization({
            payer: payer,
            invoiceId: invoiceId,
            merchant: merchant,
            token: address(maliciousToken),
            amount: PAYMENT_AMOUNT,
            nonce: 0,
            deadline: block.timestamp + 1 hours
        });

        // Sign the authorization using the original payer key.
        bytes32 digest = maliciousPayLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PAYER_PRIVATE_KEY, digest);

        bytes memory signature = abi.encodePacked(r, s, v);

        // Prepare a nested settlement call using the same authorization.
        bytes memory callbackData = abi.encodeWithSelector(IPayLinkSettlement.settlePayment.selector, auth, signature);

        // Arm the malicious token.
        maliciousToken.armReentrancy(address(maliciousPayLink), callbackData);

        // Execute the original settlement.
        vm.prank(relayer);
        IPayLinkSettlement(address(maliciousPayLink)).settlePayment(auth, signature);

        // The token attempted reentrancy.
        assertTrue(maliciousToken.reentryAttempted());

        // The nested call was rejected.
        assertFalse(maliciousToken.reentrySucceeded());

        // Confirm the rejection came from OpenZeppelin's guard.
        assertEq(maliciousToken.reentryReturnData(), abi.encodeWithSignature("ReentrancyGuardReentrantCall()"));

        // The original payment still completed exactly once.
        assertEq(maliciousPayLink.nonces(payer), 1);

        PayLink.Invoice memory invoice = maliciousPayLink.getInvoice(merchant, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Paid));

        assertEq(maliciousToken.balanceOf(payer), 100e6 - PAYMENT_AMOUNT);

        assertEq(maliciousToken.balanceOf(merchant), PAYMENT_AMOUNT);
    }

    function testAuthorizationCannotBeRedirectedToAnotherMerchant() public {
        address attacker = makeAddr("attacker");

        // Attacker creates an invoice with the same ID and amount.
        vm.prank(attacker);
        payLink.createInvoice(invoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("attacker invoice"));

        // Payer signs authorization for the legitimate merchant.
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        // Attempt to redirect the authorization.
        auth.merchant = attacker;

        _approvePayLink();

        vm.expectRevert(PayLink.InvalidSigner.selector);
        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(attacker), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    function testAuthorizationAmountCannotBeModified() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        // Modify the signed amount.
        auth.amount += 1e6;

        _approvePayLink();

        vm.expectRevert(PayLink.InvoiceAmountMismatch.selector);
        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    function testAuthorizationTokenCannotBeModified() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        // Attempt to substitute another token.
        auth.token = address(0xBEEF);

        _approvePayLink();

        vm.expectRevert(PayLink.InvalidPaymentToken.selector);
        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);
        assertEq(mockUSD.balanceOf(merchant), 0);
    }

    function testAuthorizationCannotBeReusedForAnotherInvoice() public {
        vm.prank(merchant);
        payLink.createInvoice(secondInvoiceId, PAYMENT_AMOUNT, block.timestamp + 2 days, keccak256("second invoice"));

        // Sign authorization for invoice A.
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth);

        // Attempt to substitute invoice B.
        auth.invoiceId = secondInvoiceId;

        _approvePayLink();

        vm.expectRevert(PayLink.InvalidSigner.selector);
        _settle(auth, signature);

        assertEq(payLink.nonces(payer), 0);

        PayLink.Invoice memory firstInvoice = payLink.getInvoice(merchant, invoiceId);

        PayLink.Invoice memory secondInvoice = payLink.getInvoice(merchant, secondInvoiceId);

        assertEq(uint256(firstInvoice.status), uint256(PayLink.InvoiceStatus.Open));

        assertEq(uint256(secondInvoice.status), uint256(PayLink.InvoiceStatus.Open));

        assertEq(mockUSD.balanceOf(merchant), 0);
    }
}
