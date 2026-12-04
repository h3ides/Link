// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayLink} from "../../src/PayLink.sol";
import {MockUSD} from "../../src/MockUSD.sol";

contract InvoiceTest is Test {
    PayLink internal payLink;
    MockUSD internal mockUSD;

    address internal merchantA = makeAddr("merchantA");
    address internal merchantB = makeAddr("merchantB");
    address internal customer = makeAddr("customer");

    bytes32 internal invoiceId = keccak256("INVOICE-001");
    bytes32 internal detailsHash = keccak256("Electrical installation service");

    uint256 internal constant INVOICE_AMOUNT = 25e6;
    uint256 internal invoiceExpiry;

    function setUp() public {
        mockUSD = new MockUSD(1_000_000e6);
        payLink = new PayLink(address(mockUSD));

        invoiceExpiry = block.timestamp + 1 days;
    }

    // --------------------------------------------------
    // INVOICE CREATION
    // --------------------------------------------------

    function testMerchantCanCreateInvoice() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchantA, invoiceId);

        assertEq(invoice.merchant, merchantA);
        assertEq(invoice.amount, INVOICE_AMOUNT);
        assertEq(invoice.expiry, invoiceExpiry);
        assertEq(invoice.detailsHash, detailsHash);
        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Open));
    }

    function testInvoiceCreatedEvent() public {
        vm.expectEmit(true, true, false, true);

        emit PayLink.InvoiceCreated(merchantA, invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);
    }

    // --------------------------------------------------
    // MERCHANT-SCOPED INVOICE IDS
    // --------------------------------------------------

    function testDifferentMerchantsCanReuseInvoiceId() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.prank(merchantB);

        payLink.createInvoice(invoiceId, 50e6, invoiceExpiry, keccak256("Consulting service"));

        PayLink.Invoice memory invoiceA = payLink.getInvoice(merchantA, invoiceId);

        PayLink.Invoice memory invoiceB = payLink.getInvoice(merchantB, invoiceId);

        assertEq(invoiceA.merchant, merchantA);
        assertEq(invoiceA.amount, 25e6);

        assertEq(invoiceB.merchant, merchantB);
        assertEq(invoiceB.amount, 50e6);
    }

    function testSameMerchantCannotReuseInvoiceId() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.expectRevert(PayLink.InvoiceAlreadyExists.selector);

        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, 50e6, invoiceExpiry, detailsHash);
    }

    // --------------------------------------------------
    // INPUT VALIDATION
    // --------------------------------------------------

    function testCannotCreateInvoiceWithZeroId() public {
        vm.expectRevert(PayLink.ZeroInvoiceId.selector);

        vm.prank(merchantA);

        payLink.createInvoice(bytes32(0), INVOICE_AMOUNT, invoiceExpiry, detailsHash);
    }

    function testCannotCreateInvoiceWithZeroAmount() public {
        vm.expectRevert(PayLink.ZeroAmount.selector);

        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, 0, invoiceExpiry, detailsHash);
    }

    function testCannotCreateInvoiceWithExpiredTimestamp() public {
        vm.warp(block.timestamp + 1 days);

        vm.expectRevert(PayLink.InvalidExpiry.selector);

        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, block.timestamp, detailsHash);
    }

    function testCannotCreateInvoiceWithCurrentTimestamp() public {
        vm.expectRevert(PayLink.InvalidExpiry.selector);

        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, block.timestamp, detailsHash);
    }

    // --------------------------------------------------
    // INVOICE CANCELLATION
    // --------------------------------------------------

    function testMerchantCanCancelOwnInvoice() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.expectEmit(true, true, false, false);

        emit PayLink.InvoiceCancelled(merchantA, invoiceId);

        vm.prank(merchantA);

        payLink.cancelInvoice(invoiceId);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchantA, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Cancelled));
    }

    function testCustomerCannotCancelMerchantsInvoice() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        vm.prank(customer);

        payLink.cancelInvoice(invoiceId);

        PayLink.Invoice memory invoice = payLink.getInvoice(merchantA, invoiceId);

        assertEq(uint256(invoice.status), uint256(PayLink.InvoiceStatus.Open));
    }

    function testOtherMerchantCannotCancelInvoice() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        vm.prank(merchantB);

        payLink.cancelInvoice(invoiceId);
    }

    function testCannotCancelNonexistentInvoice() public {
        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        vm.prank(merchantA);

        payLink.cancelInvoice(invoiceId);
    }

    function testCannotCancelInvoiceTwice() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.prank(merchantA);

        payLink.cancelInvoice(invoiceId);

        vm.expectRevert(PayLink.InvoiceNotOpen.selector);

        vm.prank(merchantA);

        payLink.cancelInvoice(invoiceId);
    }

    // --------------------------------------------------
    // INVOICE RETRIEVAL
    // --------------------------------------------------

    function testCannotRetrieveNonexistentInvoice() public {
        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        payLink.getInvoice(merchantA, invoiceId);
    }

    function testMerchantScopedRetrieval() public {
        vm.prank(merchantA);

        payLink.createInvoice(invoiceId, INVOICE_AMOUNT, invoiceExpiry, detailsHash);

        vm.expectRevert(PayLink.InvoiceNotFound.selector);

        payLink.getInvoice(merchantB, invoiceId);
    }
}
