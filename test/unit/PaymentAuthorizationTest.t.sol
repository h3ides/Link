// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayLink} from "../../src/PayLink.sol";
import {MockUSD} from "../../src/MockUSD.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract PaymentAuthorizationTest is Test {
    PayLink internal payLink;
    MockUSD internal mockUSD;

    uint256 internal constant PAYER_PRIVATE_KEY = 0xA11CE;
    address internal payer;
    address internal merchant;
    address internal relayer;

    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    bytes32 internal constant PAYMENT_TYPEHASH = keccak256(
        "Payment(address payer,bytes32 invoiceId,address merchant,address token,uint256 amount,uint256 nonce,uint256 deadline)"
    );

    bytes32 internal constant NAME_HASH = keccak256("PayLink");
    bytes32 internal constant VERSION_HASH = keccak256("1");

    bytes32 internal invoiceId = keccak256("INVOICE-001");
    uint256 internal constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    // function setUp() public {
    //     mockUSD = new MockUSD(1_000_000e6);
    //     payLink = new PayLink(address(mockUSD));

    //     payer = vm.addr(PAYER_PRIVATE_KEY);
    //     merchant = makeAddr("merchant");
    //     relayer = makeAddr("relayer");
    // }

    function setUp() public {
        mockUSD = new MockUSD(1_000_000e6);
        payLink = new PayLink(address(mockUSD));

        payer = vm.addr(PAYER_PRIVATE_KEY);
        merchant = makeAddr("merchant");
        relayer = makeAddr("relayer");

        vm.prank(merchant);
        payLink.createInvoice(invoiceId, 25e6, block.timestamp + 2 days, keccak256("Payment for services"));
    }

    function _authorization() internal view returns (PayLink.PaymentAuthorization memory auth) {
        auth = PayLink.PaymentAuthorization({
            payer: payer,
            invoiceId: invoiceId,
            merchant: merchant,
            token: address(mockUSD),
            amount: 25e6,
            nonce: 0,
            deadline: block.timestamp + 1 hours
        });
    }

    function _signAuthorization(PayLink.PaymentAuthorization memory auth, uint256 privateKey)
        internal
        view
        returns (bytes memory signature)
    {
        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, digest);

        signature = abi.encodePacked(r, s, v);
    }

    // Authorization

    function testValidAuthorizationPassesAllChecks() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes memory signature = _signAuthorization(auth, PAYER_PRIVATE_KEY);

        assertTrue(payLink.validatePaymentAuthorization(auth, signature));
    }

    function testRejectsNonexistentInvoice() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.invoiceId = keccak256("NONEXISTENT");

        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsCancelledInvoice() public {
        vm.prank(merchant);
        payLink.cancelInvoice(invoiceId);

        PayLink.PaymentAuthorization memory auth = _authorization();

        vm.expectRevert(PayLink.InvoiceNotOpen.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsWrongMerchant() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.merchant = makeAddr("differentMerchant");

        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsAmountDifferentFromInvoice() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.amount = 30e6;

        vm.expectRevert(PayLink.InvoiceAmountMismatch.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsWrongPaymentToken() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.token = makeAddr("wrongToken");

        vm.expectRevert(PayLink.InvalidPaymentToken.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsExpiredInvoice() public {
        vm.warp(block.timestamp + 2 days);

        PayLink.PaymentAuthorization memory auth = _authorization();

        vm.expectRevert(PayLink.InvoiceExpired.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsExpiredAuthorization() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        vm.warp(auth.deadline + 1);

        vm.expectRevert(PayLink.AuthorizationExpired.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsAuthorizationDeadlineAfterInvoiceExpiry() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.deadline = block.timestamp + 3 days;

        vm.expectRevert(PayLink.AuthorizationDeadlineAfterInvoiceExpiry.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    function testRejectsIncorrectNonce() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.nonce = 1;

        vm.expectRevert(PayLink.InvalidNonce.selector);

        payLink.validatePaymentAuthorization(auth, "");
    }

    // --------------------------------------------------
    // EIP-712 DIGEST
    // --------------------------------------------------

    function testPaymentDigestMatchesExpectedEIP712Digest() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();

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

        bytes32 domainSeparator =
            keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(payLink)));

        bytes32 expectedDigest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));

        assertEq(payLink.paymentDigest(auth), expectedDigest);
    }

    // --------------------------------------------------
    // SIGNED FIELD BINDING
    // --------------------------------------------------

    function testDigestChangesWhenPayerChanges() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.payer = makeAddr("differentPayer");

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    function testDigestChangesWhenInvoiceIdChanges() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.invoiceId = keccak256("INVOICE-002");

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    function testDigestChangesWhenMerchantChanges() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.merchant = makeAddr("differentMerchant");

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    function testDigestChangesWhenTokenChanges() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.token = makeAddr("differentToken");

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    function testDigestChangesWhenAmountChanges() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.amount += 1;

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    function testDigestChangesWhenNonceChanges() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.nonce += 1;

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    function testDigestChangesWhenDeadlineChanges() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes32 originalDigest = payLink.paymentDigest(auth);

        auth.deadline += 1;

        assertNotEq(payLink.paymentDigest(auth), originalDigest);
    }

    // --------------------------------------------------
    // DOMAIN SEPARATION
    // --------------------------------------------------

    function testDigestChangesWhenChainIdChanges() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 originalDigest = payLink.paymentDigest(auth);

        vm.chainId(block.chainid + 1);

        bytes32 changedDigest = payLink.paymentDigest(auth);

        assertNotEq(changedDigest, originalDigest);
    }

    function testDigestChangesWhenVerifyingContractChanges() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 originalDigest = payLink.paymentDigest(auth);

        PayLink secondPayLink = new PayLink(address(mockUSD));

        bytes32 changedDigest = secondPayLink.paymentDigest(auth);

        assertNotEq(changedDigest, originalDigest);
    }

    // --------------------------------------------------
    // SIGNATURE RECOVERY
    // --------------------------------------------------

    function testPayerCanSignAndRecoverPaymentDigest() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PAYER_PRIVATE_KEY, digest);

        bytes memory signature = abi.encodePacked(r, s, v);

        address recoveredSigner = ECDSA.recover(digest, signature);

        assertEq(recoveredSigner, payer);
    }

    function testDifferentPrivateKeyRecoversDifferentSigner() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        uint256 differentPrivateKey = 0xB0B;

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(differentPrivateKey, digest);

        bytes memory signature = abi.encodePacked(r, s, v);

        address recoveredSigner = ECDSA.recover(digest, signature);

        assertNotEq(recoveredSigner, payer);
    }

    function testContractAcceptsValidPayerSignature() public view {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PAYER_PRIVATE_KEY, digest);

        bytes memory signature = abi.encodePacked(r, s, v);

        assertTrue(payLink.verifySignature(auth, signature));
    }

    function testContractRejectsWrongSigner() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, digest);

        bytes memory signature = abi.encodePacked(r, s, v);

        vm.expectRevert(PayLink.InvalidSigner.selector);

        payLink.verifySignature(auth, signature);
    }

    function testContractRejectsHighSSignature() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PAYER_PRIVATE_KEY, digest);

        bytes32 highS = bytes32(SECP256K1_N - uint256(s));

        uint8 flippedV = v == 27 ? 28 : 27;

        bytes memory malleableSignature = abi.encodePacked(r, highS, flippedV);

        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureS.selector, highS));

        payLink.verifySignature(auth, malleableSignature);
    }

    function testContractRejectsInvalidV() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes32 digest = payLink.paymentDigest(auth);

        (,, bytes32 s) = vm.sign(PAYER_PRIVATE_KEY, digest);

        bytes memory invalidSignature = abi.encodePacked(bytes32(uint256(1)), s, uint8(29));

        vm.expectRevert(ECDSA.ECDSAInvalidSignature.selector);

        payLink.verifySignature(auth, invalidSignature);
    }

    function testContractRejectsZeroPayer() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        auth.payer = address(0);

        bytes memory signature = new bytes(65);

        vm.expectRevert(PayLink.ZeroPayer.selector);

        payLink.verifySignature(auth, signature);
    }

    function testContractRejectsInvalidSignatureLength() public {
        PayLink.PaymentAuthorization memory auth = _authorization();

        bytes memory malformedSignature = new bytes(64);

        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 64));

        payLink.verifySignature(auth, malformedSignature);
    }

    function testValidationDoesNotConsumePayerNonce() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth, PAYER_PRIVATE_KEY);

        assertEq(payLink.nonces(payer), 0);

        payLink.validatePaymentAuthorization(auth, signature);

        assertEq(payLink.nonces(payer), 0);
    }

    function testSameAuthorizationCanBeValidatedRepeatedly() public {
        PayLink.PaymentAuthorization memory auth = _authorization();
        bytes memory signature = _signAuthorization(auth, PAYER_PRIVATE_KEY);

        assertTrue(payLink.validatePaymentAuthorization(auth, signature));
        assertTrue(payLink.validatePaymentAuthorization(auth, signature));

        assertEq(payLink.nonces(payer), 0);
    }
}
