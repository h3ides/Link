
import {
    Contract,
    JsonRpcProvider,
    Wallet,
    TypedDataEncoder,
    getAddress,
} from "ethers";

import assert from "node:assert/strict";

import { serverConfig as config } from "./serverConfig.js";
import {
    createPaymentDomain,
    paymentTypes,
    signPaymentAuthorization,
} from "./signer.js";
import { relayPayment, closeRelayer } from "./relayer.js";

const domain = createPaymentDomain(config);
const PAYLINK_ABI = [
    "function paymentToken() view returns (address)",
    "function paymentDigest((address payer,bytes32 invoiceId,address merchant,address token,uint256 amount,uint256 nonce,uint256 deadline) auth) view returns (bytes32)",
    "function getInvoice(address merchant,bytes32 invoiceId) view returns (tuple(address merchant,uint256 amount,uint256 expiry,bytes32 detailsHash,uint8 status))",
    "function nonces(address owner) view returns (uint256)",
];

const TOKEN_ABI = [
    "function allowance(address owner,address spender) view returns (uint256)",
    "function balanceOf(address account) view returns (uint256)",
];

const INVOICE_ID =
    "0x4c6214bbe853742538799e85e1c1f3f2ba426e2dcefb119cbb9f46fc7d5721b1";

async function main(): Promise<void> {
    const provider = new JsonRpcProvider(config.rpcUrl, config.chainId);

    try {
        // 1. Load the merchant and customer.
        const bob = new Wallet(config.bobPrivateKey, provider);
        const alice = new Wallet(config.alicePrivateKey, provider);

        const bobAddress = getAddress(await bob.getAddress());
        const aliceAddress = getAddress(await alice.getAddress());

        console.log("Merchant (Bob):", bobAddress);
        console.log("Payer (Alice): ", aliceAddress);

        // 2. Verify the network.
        const network = await provider.getNetwork();

        assert.equal(
            network.chainId,
            BigInt(config.chainId),
            "Connected to unexpected chain",
        );

        assert.equal(
            network.chainId,
            11155111n,
            "This test must run against Sepolia",
        );

        const payLink = new Contract(
            config.payLinkAddress,
            PAYLINK_ABI,
            provider,
        );

        const tokenAddress = getAddress(
            await payLink.getFunction("paymentToken").staticCall() as string,
        );

        assert.equal(
            tokenAddress,
            getAddress(config.tokenAddress),
            "Token address mismatch",
        );

        const token = new Contract(tokenAddress, TOKEN_ABI, provider);

        // 3. Load and validate Bob's existing Sepolia invoice.
        const invoice = await payLink
            .getFunction("getInvoice")
            .staticCall(bobAddress, INVOICE_ID);

        assert.equal(
            getAddress(invoice.merchant),
            bobAddress,
            "Invoice merchant mismatch",
        );

        assert.equal(
            Number(invoice.status),
            1,
            "Invoice is not Open",
        );

        const amount = BigInt(invoice.amount);
        const expiry = BigInt(invoice.expiry);

        assert.equal(
            amount,
            10_000_000n,
            "Unexpected invoice amount",
        );

        const latestBlock = await provider.getBlock("latest");

        if (!latestBlock) {
            throw new Error("Could not retrieve latest block");
        }

        const deadline = expiry - 60n;

        assert.ok(
            deadline > BigInt(latestBlock.timestamp),
            "Invoice has expired or is too close to expiry",
        );

        console.log("\nPASS: Existing Sepolia invoice verified.");
        console.log("Invoice ID:", INVOICE_ID);
        console.log("Invoice amount:", amount.toString(), "base units");

        // 4. Verify Alice's existing allowance and token balance.
        const allowance = await token
            .getFunction("allowance")
            .staticCall(aliceAddress, config.payLinkAddress) as bigint;

        const aliceBalanceBefore = await token
            .getFunction("balanceOf")
            .staticCall(aliceAddress) as bigint;

        const bobBalanceBefore = await token
            .getFunction("balanceOf")
            .staticCall(bobAddress) as bigint;

        assert.ok(
            allowance >= amount,
            "Alice's existing allowance is insufficient",
        );

        assert.ok(
            aliceBalanceBefore >= amount,
            "Alice's token balance is insufficient",
        );

        console.log("PASS: Existing allowance verified.");
        console.log("PASS: Alice has sufficient mUSD.");

        // 5. Alice signs the payment authorization.
        const { authorization, signature } =
            await signPaymentAuthorization(
                alice,
                config,
                bobAddress,
                INVOICE_ID,
                deadline,
            );

        const ethersDigest = TypedDataEncoder.hash(
            domain,
            paymentTypes,
            authorization,
        );

        const solidityDigest = await payLink
            .getFunction("paymentDigest")
            .staticCall(authorization) as string;

        assert.equal(
            ethersDigest.toLowerCase(),
            solidityDigest.toLowerCase(),
            "EIP-712 digest mismatch",
        );

        console.log("PASS: Ethers and Solidity digests match.");
        console.log("PASS: Alice signed the authorization.");

        // 6. Record balances and nonce before settlement.
        const nonceBefore = await payLink
            .getFunction("nonces")
            .staticCall(aliceAddress) as bigint;

        assert.equal(
            nonceBefore,
            authorization.nonce,
            "Unexpected payer nonce before settlement",
        );

        // 7. Relayer submits Alice's signed authorization.
        const settleReceipt = await relayPayment(
            authorization,
            signature,
        );

        assert.equal(
            settleReceipt.status,
            1,
            "Settlement transaction failed",
        );

        console.log("PASS: Relayer submitted settlement.");
        console.log("Settlement transaction:", settleReceipt.hash);

        // 8. Verify token balances after settlement.
        const aliceBalanceAfter = await token
            .getFunction("balanceOf")
            .staticCall(aliceAddress) as bigint;

        const bobBalanceAfter = await token
            .getFunction("balanceOf")
            .staticCall(bobAddress) as bigint;

        assert.equal(
            aliceBalanceBefore - aliceBalanceAfter,
            amount,
            "Alice's balance did not decrease by invoice amount",
        );

        assert.equal(
            bobBalanceAfter - bobBalanceBefore,
            amount,
            "Bob did not receive the invoice amount",
        );

        console.log("PASS: Alice's balance decreased by 10 mUSD.");
        console.log("PASS: Bob received 10 mUSD.");

        // 9. Verify invoice status is Paid.
        const invoiceAfter = await payLink
            .getFunction("getInvoice")
            .staticCall(bobAddress, INVOICE_ID);

        assert.equal(
            Number(invoiceAfter.status),
            2,
            "Invoice status is not Paid",
        );

        console.log("PASS: Invoice status is Paid.");

        // 10. Verify nonce incremented exactly once.
        const nonceAfter = await payLink
            .getFunction("nonces")
            .staticCall(aliceAddress) as bigint;

        assert.equal(
            nonceAfter,
            nonceBefore + 1n,
            "Payer nonce did not increment exactly once",
        );

        console.log("PASS: Alice's nonce incremented exactly once.");

        // 11. Verify exactly the invoice amount was consumed.
        const allowanceAfter = await token
            .getFunction("allowance")
            .staticCall(aliceAddress, config.payLinkAddress) as bigint;

        assert.equal(
            allowance - allowanceAfter,
            amount,
            "Allowance was not consumed by the invoice amount",
        );

        console.log("PASS: Existing allowance was consumed correctly.");

        console.log("\n==================================");
        console.log("PAYLINK SEPOLIA SETTLEMENT PASSED");
        console.log("==================================");
    } finally {
        await closeRelayer();
        await provider.destroy();
    }
}

main().catch((error: unknown) => {
    console.error("\nPAYLINK SEPOLIA SETTLEMENT FAILED:");
    console.error(error);
    process.exitCode = 1;
});
