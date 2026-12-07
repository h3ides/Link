
SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c
.ONESHELL:

ANVIL_RPC_URL ?= http://127.0.0.1:8545
QDAY_FORK_RPC_URL ?= http://127.0.0.1:8545

ANVIL_CHAIN_ID := 31337
QDAY_FORK_CHAIN_ID := 440050
QDAY_TESTNET_CHAIN_ID := 44005

.PHONY: help anvil qday-fork \
        anvil-deploy-token anvil-deploy-paylink \
        fork-check fork-deploy \
        qday-check qday-deploy

help:
	@echo "PayLink deployment commands:"
	@echo ""
	@echo "  make anvil                 Start a fresh Anvil node"
	@echo "  make anvil-deploy-token    Deploy MockUSD to Anvil"
	@echo "  make anvil-deploy-paylink  Deploy PayLink to Anvil"
	@echo ""
	@echo "  make qday-fork             Start a QDay testnet fork"
	@echo "  make fork-check            Check the local QDay fork"
	@echo "  make fork-deploy           Deploy PayLink to the local fork"
	@echo ""
	@echo "  make qday-check            Check QDay Testnet configuration"
	@echo "  make qday-deploy           Deploy PayLink to QDay Testnet"

# -------------------------------------------------------------------
# Fresh local Anvil
# -------------------------------------------------------------------

anvil:
	anvil --host 127.0.0.1 --port 8545 --chain-id $(ANVIL_CHAIN_ID)

anvil-deploy-token:
	: "$${ANVIL_PRIVATE_KEY:?Set ANVIL_PRIVATE_KEY to an Anvil account key}"
	actual_chain_id=$$(cast chain-id --rpc-url "$(ANVIL_RPC_URL)")
	if [[ "$$actual_chain_id" != "$(ANVIL_CHAIN_ID)" ]]; then
	    echo "Wrong network: expected Anvil chain $(ANVIL_CHAIN_ID), got $$actual_chain_id"
	    exit 1
	fi
	export DEPLOYER_PRIVATE_KEY="$$ANVIL_PRIVATE_KEY"
	forge script script/DeployMockUSD.s.sol:DeployMockUSD \
	    --rpc-url "$(ANVIL_RPC_URL)" --broadcast -vvvv

anvil-deploy-paylink:
	: "$${ANVIL_PRIVATE_KEY:?Set ANVIL_PRIVATE_KEY to an Anvil account key}"
	: "$${ANVIL_TOKEN_ADDRESS:?Set ANVIL_TOKEN_ADDRESS to the deployed MockUSD address}"
	actual_chain_id=$$(cast chain-id --rpc-url "$(ANVIL_RPC_URL)")
	if [[ "$$actual_chain_id" != "$(ANVIL_CHAIN_ID)" ]]; then
	    echo "Wrong network: expected Anvil chain $(ANVIL_CHAIN_ID), got $$actual_chain_id"
	    exit 1
	fi
	token_code=$$(cast code "$$ANVIL_TOKEN_ADDRESS" --rpc-url "$(ANVIL_RPC_URL)")
	if [[ "$$token_code" == "0x" ]]; then
	    echo "No token contract found at ANVIL_TOKEN_ADDRESS"
	    exit 1
	fi
	export DEPLOYER_PRIVATE_KEY="$$ANVIL_PRIVATE_KEY"
	export TOKEN_ADDRESS="$$ANVIL_TOKEN_ADDRESS"
	forge script script/DeployPayLink.s.sol:DeployPayLink \
	    --rpc-url "$(ANVIL_RPC_URL)" --broadcast -vvvv

# -------------------------------------------------------------------
# QDay Aevum local fork
# -------------------------------------------------------------------

qday-fork:
	test -f .env
	set -a
	source .env
	set +a
	: "$${QDAY_RPC_URL:?QDAY_RPC_URL is missing from .env}"
	anvil --fork-url "$$QDAY_RPC_URL" \
	    --host 127.0.0.1 \
	    --port 8545 \
	    --chain-id $(QDAY_FORK_CHAIN_ID) \
	    --hardfork shanghai

fork-check:
	test -f .env
	set -a
	source .env
	set +a
	actual_chain_id=$$(cast chain-id --rpc-url "$(QDAY_FORK_RPC_URL)")
	if [[ "$$actual_chain_id" != "$(QDAY_FORK_CHAIN_ID)" ]]; then
	    echo "Wrong network: expected fork chain $(QDAY_FORK_CHAIN_ID), got $$actual_chain_id"
	    exit 1
	fi
	token_code=$$(cast code "$$TOKEN_ADDRESS" --rpc-url "$(QDAY_FORK_RPC_URL)")
	if [[ "$$token_code" == "0x" ]]; then
	    echo "No token contract found at TOKEN_ADDRESS on the fork"
	    exit 1
	fi
	echo "QDay fork is reachable. Chain ID: $$actual_chain_id"
	echo "Fork token: $$TOKEN_ADDRESS"

fork-deploy:
	test -f .env
	set -a
	source .env
	set +a
	: "$${FORK_DEPLOYER_PRIVATE_KEY:?Export FORK_DEPLOYER_PRIVATE_KEY using a local Anvil key}"
	actual_chain_id=$$(cast chain-id --rpc-url "$(QDAY_FORK_RPC_URL)")
	if [[ "$$actual_chain_id" != "$(QDAY_FORK_CHAIN_ID)" ]]; then
	    echo "Wrong network: expected fork chain $(QDAY_FORK_CHAIN_ID), got $$actual_chain_id"
	    exit 1
	fi
	token_code=$$(cast code "$$TOKEN_ADDRESS" --rpc-url "$(QDAY_FORK_RPC_URL)")
	if [[ "$$token_code" == "0x" ]]; then
	    echo "No token contract found at TOKEN_ADDRESS on the fork"
	    exit 1
	fi
	export DEPLOYER_PRIVATE_KEY="$$FORK_DEPLOYER_PRIVATE_KEY"
	forge script script/DeployPayLink.s.sol:DeployPayLink \
	    --rpc-url "$(QDAY_FORK_RPC_URL)" --broadcast -vvvv

# -------------------------------------------------------------------
# QDay Aevum Testnet
# -------------------------------------------------------------------

qday-check:
	test -f .env
	set -a
	source .env
	set +a
	: "$${RPC_URL:?RPC_URL is missing from .env}"
	: "$${TOKEN_ADDRESS:?TOKEN_ADDRESS is missing from .env}"
	: "$${PAYLINK_ADDRESS:?PAYLINK_ADDRESS is missing from .env}"
	if [[ "$$CHAIN_ID" != "$(QDAY_TESTNET_CHAIN_ID)" ]]; then
	    echo "Configured CHAIN_ID must be $(QDAY_TESTNET_CHAIN_ID), got $$CHAIN_ID"
	    exit 1
	fi
	actual_chain_id=$$(cast chain-id --rpc-url "$$RPC_URL")
	if [[ "$$actual_chain_id" != "$(QDAY_TESTNET_CHAIN_ID)" ]]; then
	    echo "RPC is on chain $$actual_chain_id, not QDay Testnet"
	    exit 1
	fi
	token_code=$$(cast code "$$TOKEN_ADDRESS" --rpc-url "$$RPC_URL")
	paylink_code=$$(cast code "$$PAYLINK_ADDRESS" --rpc-url "$$RPC_URL")
	if [[ "$$token_code" == "0x" ]]; then
	    echo "TOKEN_ADDRESS has no contract code on QDay Testnet"
	    exit 1
	fi
	if [[ "$$paylink_code" == "0x" ]]; then
	    echo "PAYLINK_ADDRESS has no contract code on QDay Testnet"
	    exit 1
	fi
	echo "QDay Testnet configuration verified."
	echo "Chain ID: $$actual_chain_id"
	echo "Token: $$TOKEN_ADDRESS"
	echo "PayLink: $$PAYLINK_ADDRESS"

qday-deploy:
	test -f .env
	set -a
	source .env
	set +a
	: "$${DEPLOYER_PRIVATE_KEY:?DEPLOYER_PRIVATE_KEY is missing from .env}"
	: "$${TOKEN_ADDRESS:?TOKEN_ADDRESS is missing from .env}"
	if [[ "$$CHAIN_ID" != "$(QDAY_TESTNET_CHAIN_ID)" ]]; then
	    echo "Refusing deployment: CHAIN_ID must be $(QDAY_TESTNET_CHAIN_ID)"
	    exit 1
	fi
	actual_chain_id=$$(cast chain-id --rpc-url "$$RPC_URL")
	if [[ "$$actual_chain_id" != "$(QDAY_TESTNET_CHAIN_ID)" ]]; then
	    echo "Refusing deployment: RPC is on chain $$actual_chain_id"
	    exit 1
	fi
	token_code=$$(cast code "$$TOKEN_ADDRESS" --rpc-url "$$RPC_URL")
	if [[ "$$token_code" == "0x" ]]; then
	    echo "Refusing deployment: TOKEN_ADDRESS has no contract code"
	    exit 1
	fi
	if [[ -n "$${PAYLINK_ADDRESS:-}" ]]; then
	    existing_paylink_code=$$(cast code "$$PAYLINK_ADDRESS" --rpc-url "$$RPC_URL")
	    if [[ "$$existing_paylink_code" != "0x" ]]; then
	        echo "Refusing deployment: PAYLINK_ADDRESS already contains a contract"
	        echo "Existing PayLink: $$PAYLINK_ADDRESS"
	        echo "Run make qday-check to verify the existing deployment."
	        exit 1
	    fi
	fi
	echo "Deploying PayLink to QDay Testnet (chain $$actual_chain_id)..."
	forge script script/DeployPayLink.s.sol:DeployPayLink \
	    --rpc-url "$$RPC_URL" --broadcast -vvvv
