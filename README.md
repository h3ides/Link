# PayLink

**Gas-sponsored ERC-20 payments using EIP-712 signed authorizations.**

PayLink is a blockchain-based payment request system that allows merchants to create invoices and customers to authorize payments without submitting the settlement transaction themselves.

A merchant creates an invoice, a customer reviews and authorizes it using their wallet, and a relayer submits the signed authorization to the PayLink smart contract. The contract validates the authorization and transfers the payment tokens directly from the customer to the merchant.

This project is deployed on the **Ethereum Sepolia testnet** and uses a mock ERC-20 token for demonstration and testing.

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [How It Works](#how-it-works)
- [Architecture](#architecture)
- [Smart Contracts](#smart-contracts)
- [Offchain Application](#offchain-application)
- [Technology Stack](#technology-stack)
- [Repository Structure](#repository-structure)
- [Sepolia Deployment](#sepolia-deployment)
- [Prerequisites](#prerequisites)
- [Environment Configuration](#environment-configuration)
- [Installation and Local Development](#installation-and-local-development)
- [Testing](#testing)
- [Application Screenshots](#application-screenshots)
- [Security Considerations](#security-considerations)
- [Current Limitations](#current-limitations)

---

## Overview

Traditional blockchain payments require the customer to construct, sign, and broadcast an onchain transaction, including paying its gas fee.

PayLink separates payment authorization from payment execution.

The customer approves the ERC-20 token allowance and signs an EIP-712 payment authorization. A separate relayer submits that authorization to the smart contract and pays the transaction gas fee.

The smart contract independently validates the authorization before executing the token transfer.

**The key idea:** the customer authorizes the payment, while the relayer handles transaction submission.

The relayer does not receive the customer's tokens. The payment is transferred directly from the customer's wallet to the merchant's wallet by the smart contract.

---

## Features

### Merchant

- Connect an Ethereum wallet.
- Create payment invoices.
- Specify payment amounts and expiration times.
- Attach payment descriptions.
- Generate shareable customer payment links.
- View invoice history.
- Monitor invoice status.
- Cancel unpaid open invoices.

### Customer

- Open a merchant-generated payment link.
- Retrieve and verify invoice information from Sepolia.
- View the merchant, payment amount, and description.
- Connect a wallet.
- Check ERC-20 token balance and allowance.
- Approve token spending.
- Sign EIP-712 payment authorizations.
- Submit signed authorizations for relayer execution.
- View payment history and transaction references.

### Protocol

- Merchant-scoped invoice identifiers.
- Invoice expiration enforcement.
- Merchant-authorized invoice cancellation.
- EIP-712 typed-data signatures.
- Sequential payer nonces.
- Authorization deadline validation.
- ERC-20 payment-token validation.
- Reentrancy protection during settlement.
- Direct customer-to-merchant token transfers.

---

## How It Works

PayLink follows a merchant-created, customer-authorized, relayer-executed payment flow.

### 1. Merchant creates an invoice

The merchant connects a wallet and creates an invoice by specifying:

- Payment amount.
- Expiration time.
- Payment description.

The application generates an invoice identifier and hashes the description.

The merchant signs and broadcasts the `createInvoice()` transaction.

The contract records the invoice under the merchant's address and emits an `InvoiceCreated` event.

### 2. Customer reviews the invoice

The merchant shares the generated payment URL with the customer.

The customer-facing page retrieves the invoice from the PayLink contract using:

- Merchant address.
- Invoice identifier.

The application checks the invoice status, expiry, and associated details hash before allowing payment.

### 3. Customer approves token spending

The customer connects their wallet.

The application checks the customer's mUSD balance and allowance.

If the allowance is insufficient, the customer submits an ERC-20 approval transaction.

### 4. Customer signs the payment authorization

The customer signs an EIP-712 typed-data message containing:

- Payer address.
- Invoice identifier.
- Merchant address.
- Payment token.
- Payment amount.
- Nonce.
- Authorization deadline.

The signature authorizes the specified payment but does not itself execute the transfer.

### 5. Relayer submits the authorization

The signed authorization is sent to the PayLink backend.

The relayer submits the authorization and signature to `settlePayment()`.

The relayer pays the transaction gas fee.

### 6. Contract validates and settles the payment

The PayLink contract validates:

- Invoice existence.
- Invoice status.
- Invoice expiration.
- Authorization deadline.
- Authorization deadline relative to invoice expiry.
- Payment token.
- Payment amount.
- Payer nonce.
- EIP-712 signature.

If validation succeeds, the contract consumes the payer's nonce, marks the invoice as paid, and transfers the ERC-20 tokens directly from the customer to the merchant.

The contract emits a `PaymentSettled` event.

### 7. Merchant can cancel an open invoice

The issuing merchant can cancel an unpaid invoice from the merchant dashboard.

Cancellation is an onchain transaction signed by the merchant and paid for by the merchant.

Once cancelled, the invoice cannot be settled.

---

## Architecture

PayLink consists of three main components.

| Component | Responsibility |
|---|---|
| Smart contracts | Invoice management, authorization validation, and settlement |
| Frontend | Merchant and customer interfaces, wallet interaction, and typed-data signing |
| Relayer backend | Receives signed authorizations and submits settlement transactions |

### Payment flow

```text
             MERCHANT
                 |
                 | Create invoice
                 v
          PAYLINK CONTRACT
                 |
                 | Generate payment link
                 v
             CUSTOMER
                 |
                 | Review invoice
                 | Approve token allowance
                 | Sign EIP-712 authorization
                 v
          RELAYER BACKEND
                 |
                 | Submit signed authorization
                 | Pay transaction gas
                 v
          PAYLINK CONTRACT
                 |
                 | Validate authorization
                 | Consume payer nonce
                 | Mark invoice as paid
                 | Transfer ERC-20 tokens
                 v
       MERCHANT RECEIVES TOKENS
```

### Separation of responsibilities

- **Merchant:** creates and manages invoices.
- **Customer:** controls the wallet, approves token spending, and authorizes payments.
- **Relayer:** submits authorized settlement transactions and pays their gas fees.
- **PayLink contract:** enforces the payment rules and executes settlement.

The relayer and deployer are separate roles. The relayer does not need to be the contract deployer or merchant.

---

## Smart Contracts

### `src/PayLink.sol`

The core payment protocol.

#### Invoice management

The contract supports:

- `createInvoice()` — creates a merchant-owned invoice.
- `getInvoice()` — retrieves invoice information.
- `cancelInvoice()` — allows the issuing merchant to cancel an open invoice.

Invoices are stored using a merchant-scoped mapping:

`merchant address => invoice ID => invoice`

This allows different merchants to use the same invoice identifier without conflicting with each other.

#### Invoice statuses

| Status | Value | Meaning |
|---|---:|---|
| None | 0 | Invoice does not exist |
| Open | 1 | Invoice is awaiting payment |
| Paid | 2 | Payment has been settled |
| Cancelled | 3 | Merchant cancelled the invoice |

The frontend also displays an expired status when an open invoice passes its expiry time.

#### Payment authorization

The contract uses EIP-712 typed-data signatures.

The signed `PaymentAuthorization` contains:

- `payer`
- `invoiceId`
- `merchant`
- `token`
- `amount`
- `nonce`
- `deadline`

The domain binds the signature to the PayLink protocol, version, chain ID, and verifying contract.

#### Settlement

`settlePayment()` validates the authorization before transferring tokens.

The function uses OpenZeppelin's `SafeERC20` and `ReentrancyGuard`.

The payer's nonce is incremented during successful settlement, preventing authorization reuse.

### `src/MockUSD.sol`

An ERC-20 mock payment token used for the Sepolia demonstration.

| Property | Value |
|---|---|
| Name | Mock USD |
| Symbol | mUSD |
| Decimals | 6 |
| Initial supply | 1,000,000 mUSD |

The token is deployed by the deployment script and its initial supply is minted to the deployer.

**mUSD is a test token, not real USD or a production stablecoin.**

---

## Offchain Application

The offchain application is implemented using TypeScript, Vite, and ethers.js.

### Frontend pages

| Route | Purpose |
|---|---|
| `/` | Landing page |
| `/merchant` | Merchant dashboard |
| `/customer` | Customer dashboard and payment history |
| `/pay` | Customer invoice payment page |

### Important frontend modules

| File | Responsibility |
|---|---|
| `offchain/app/landing.ts` | Landing page |
| `offchain/app/main.ts` | Merchant dashboard |
| `offchain/app/customer.ts` | Customer dashboard |
| `offchain/app/pay.ts` | Customer invoice payment flow |
| `offchain/app/router.ts` | Frontend route selection |
| `offchain/app/styles.css` | Shared application styling |
| `offchain/src/wallet.ts` | Wallet connection and account events |
| `offchain/src/invoice.ts` | Invoice retrieval and status handling |
| `offchain/src/invoiceWriter.ts` | Invoice creation and cancellation |
| `offchain/src/invoiceHistory.ts` | Merchant and customer payment history |
| `offchain/src/signer.ts` | EIP-712 payment authorization |
| `offchain/src/relayer.ts` | Relayer settlement execution |
| `offchain/src/server.ts` | HTTP API for payment relay requests |
| `offchain/src/publicConfig.ts` | Frontend configuration |
| `offchain/src/serverConfig.ts` | Backend configuration |

The frontend reads public network and contract configuration from the root environment file. The relayer private key remains on the backend and must never be exposed to the browser.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Smart contracts | Solidity 0.8.24 |
| Development framework | Foundry |
| Contract libraries | OpenZeppelin Contracts |
| Blockchain | Ethereum Sepolia |
| Token standard | ERC-20 |
| Payment authorization | EIP-712 |
| Frontend | TypeScript, Vite |
| Blockchain interaction | ethers.js v6 |
| Backend | Node.js, TypeScript |
| Backend development | tsx |
| Version control | Git |
| Continuous integration | GitHub Actions |

---

## Repository Structure

```text
PayLink/
├── .github/
│   └── workflows/
│       └── test.yml
│
├── docs/
│   └── screenshots/
│       ├── LandingPage.png
│       ├── WalletConnection.png
│       ├── MerchantHistory.png
│       ├── PaymentURL.png
│       ├── PaymentHistory.png
│       └── InvoiceCancellation.png
│
├── lib/
│   ├── forge-std/
│   └── openzeppelin-contracts/
│
├── offchain/
│   ├── app/
│   │   ├── customer.ts
│   │   ├── landing.ts
│   │   ├── main.ts
│   │   ├── pay.ts
│   │   ├── router.ts
│   │   └── styles.css
│   │
│   ├── src/
│   │   ├── crossLanguageTest.ts
│   │   ├── invoice.ts
│   │   ├── invoiceHistory.ts
│   │   ├── invoiceWriter.ts
│   │   ├── publicConfig.ts
│   │   ├── relayer.ts
│   │   ├── server.ts
│   │   ├── serverConfig.ts
│   │   ├── signer.ts
│   │   └── wallet.ts
│   │
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── vite.config.ts
│
├── script/
│   └── DeployPayLink.s.sol
│
├── src/
│   ├── MockUSD.sol
│   └── PayLink.sol
│
├── test/
│   └── unit/
│       ├── InvoiceTest.t.sol
│       ├── PaymentAuthorizationTest.t.sol
│       └── SettlementTest.t.sol
│
├── .env.example
├── .gitignore
├── .gitmodules
├── foundry.lock
├── foundry.toml
├── Makefile
├── README.md
└── vite.config.ts
```

---

## Sepolia Deployment

PayLink is deployed on the Ethereum Sepolia testnet.

**Network details**

| Property | Value |
|---|---|
| Network | Ethereum Sepolia |
| Chain ID | `11155111` |
| Payment token | MockUSD (mUSD) |
| Token decimals | 6 |
| Deployment block | `12251661` |

**Deployed contracts**

| Contract | Address | Explorer |
|---|---|---|
| PayLink | `0x63Ee56eDC4505C73dCDdf34d1c2D85FA00421A89` | [View on Sepolia Etherscan](https://sepolia.etherscan.io/address/0x63Ee56eDC4505C73dCDdf34d1c2D85FA00421A89) |
| MockUSD | `0x37d266f1506DD20874E6B2Ea7fC7B6Ea422B6a64` | [View on Sepolia Etherscan](https://sepolia.etherscan.io/address/0x37d266f1506DD20874E6B2Ea7fC7B6Ea422B6a64) |

The deployment script deploys the MockUSD token first and then deploys PayLink with the token address.

The deployed contracts are verified on Sepolia Etherscan.

---

## Prerequisites

Install the following before running the project:

- Git
- Foundry (Forge and Cast)
- Node.js and npm
- An Ethereum wallet browser extension, such as MetaMask
- Sepolia ETH for wallet transactions
- A Sepolia RPC endpoint

The merchant needs Sepolia ETH to create or cancel invoices.

The customer needs Sepolia ETH for token approval and Sepolia mUSD for payments.

The relayer needs Sepolia ETH to submit settlement transactions.

---

## Environment Configuration

The project uses a root `.env` file for configuration.

Start by copying the example:

```bash
cp .env.example .env
```

Configure the following variables in `.env`:

| Variable | Purpose |
|---|---|
| `RPC_URL` | Sepolia RPC endpoint |
| `CHAIN_ID` | Network chain ID (`11155111`) |
| `PAYLINK_ADDRESS` | Deployed PayLink contract |
| `TOKEN_ADDRESS` | Deployed MockUSD contract |
| `ETHERSCAN_API_KEY` | Etherscan API key for deployment verification |
| `DEPLOYER_PRIVATE_KEY` | Deployment account private key |
| `DEPLOYER_ADDRESS` | Deployment account address |
| `RELAYER_PRIVATE_KEY` | Relayer account private key |
| `RELAYER_ADDRESS` | Relayer account address |
| `API_HOST` | Backend bind address |
| `API_PORT` | Backend port |
| `API_PROXY_TARGET` | Frontend development proxy target |
| `PAYLINK_DEPLOYMENT_BLOCK` | PayLink deployment block |
| `EXPLORER_TX_BASE_URL` | Sepolia transaction explorer base URL |

For the existing local configuration, the application uses:

- Frontend: `http://localhost:5173`
- Backend: `http://127.0.0.1:3001`
- Chain ID: `11155111`

Example non-secret local settings:

```dotenv
CHAIN_ID=11155111

API_HOST=127.0.0.1
API_PORT=3001
API_PROXY_TARGET=http://127.0.0.1:3001

PAYLINK_DEPLOYMENT_BLOCK=12251661
EXPLORER_TX_BASE_URL=https://sepolia.etherscan.io/tx/
```

Use the deployed contract addresses listed above for the Sepolia configuration.

**Security:** Never commit `.env`, private keys, RPC credentials, or other secrets. The `.env.example` file contains placeholders only.

---

## Installation and Local Development

Clone the repository:

```bash
git clone https://github.com/h3ides/Link.git
cd Link
```

Install Foundry dependencies:

```bash
forge install
```

Install frontend and backend dependencies:

```bash
npm install --prefix offchain
```

Configure the root `.env` file as described above.

### 1. Start the relayer backend

Open a terminal at the project root:

```bash
npm run dev:server --prefix offchain
```

The backend should listen on:

```text
127.0.0.1:3001
```

### 2. Start the frontend

Open a second terminal at the project root:

```bash
npm run dev --prefix offchain
```

Vite will provide the local frontend URL, normally:

```text
http://localhost:5173
```

### 3. Open the application

Use the following routes:

- Landing page: `http://localhost:5173/`
- Merchant dashboard: `http://localhost:5173/merchant`
- Customer dashboard: `http://localhost:5173/customer`

The customer payment page is opened through a payment URL generated by the merchant dashboard.

Make sure the wallet is connected to Sepolia.

---

## Testing

The Solidity contracts are tested using Foundry.

Run the complete test suite:

```bash
forge test -vvv
```

Check formatting:

```bash
forge fmt --check
```

Build the contracts:

```bash
forge build --sizes
```

Run the offchain TypeScript type check:

```bash
npm run typecheck --prefix offchain
```

Build the frontend:

```bash
npm run build --prefix offchain
```

### Smart contract test coverage

The Foundry test suite contains 64 tests across three test files.

| Test file | Coverage |
|---|---|
| `InvoiceTest.t.sol` | Invoice creation, uniqueness, merchant ownership, retrieval, and cancellation |
| `PaymentAuthorizationTest.t.sol` | EIP-712 digest construction, signatures, nonce validation, token and amount checks, and authorization deadlines |
| `SettlementTest.t.sol` | Token transfers, invoice status changes, nonce consumption, replay prevention, failed transfers, and reentrancy protection |

The GitHub Actions workflow runs:

- `forge fmt --check`
- `forge build --sizes`
- `forge test -vvv`

---

## Application Screenshots

### 1. Landing Page

The PayLink application landing page.

![PayLink Landing Page](docs/screenshots/LandingPage.png)

### 2. Wallet Connection

Wallet connection to the Sepolia network.

![Wallet Connection](docs/screenshots/WalletConnection.png)

### 3. Merchant Dashboard

Merchant invoice creation and invoice history.

![Merchant Dashboard](docs/screenshots/MerchantHistory.png)

### 4. Customer Payment URL

The customer-facing invoice payment page.

![Customer Payment URL](docs/screenshots/PaymentURL.png)

### 5. Customer Payment History

Customer payment history and transaction references.

![Customer Payment History](docs/screenshots/PaymentHistory.png)

### 6. Invoice Cancellation

A merchant cancels an open invoice on Sepolia. The cancelled invoice is reflected in merchant history and is no longer payable by the customer.

![Invoice Cancellation](docs/screenshots/InvoiceCancellation.png)

---

## Security Considerations

PayLink incorporates several protections at the smart-contract level:

- **EIP-712 signatures:** payment authorizations are structured and domain-separated.
- **Chain and contract binding:** the EIP-712 domain includes the chain ID and verifying contract address.
- **Sequential nonces:** prevents successful reuse of an authorization.
- **Deadline enforcement:** prevents expired authorizations from being settled.
- **Invoice validation:** the contract checks invoice ownership, status, expiry, token, and amount.
- **Reentrancy protection:** settlement is protected by OpenZeppelin's `ReentrancyGuard`.
- **Safe token transfers:** OpenZeppelin's `SafeERC20` is used for ERC-20 transfers.
- **Server-side relayer key:** the relayer private key is kept in backend configuration and is not exposed to the frontend.

The customer remains in control of the wallet and must explicitly approve token spending and sign each payment authorization.

---

## Current Limitations

- The project is a Sepolia testnet proof of concept.
- MockUSD is a demonstration token and has no real monetary value.
- The application currently targets the configured ERC-20 payment token.
- The relayer backend is a local development service in the current setup.
- The frontend and backend are intended for local development and demonstration.
- Production deployment would require additional operational, security, monitoring, and infrastructure considerations.

---

## License

This project is released under the MIT License.
