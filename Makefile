.PHONY: sepolia-check sepolia-dep

sepolia-check:
	@set -eu; \
	set -a; . ./.env; set +a; \
	: "$${RPC_URL:?Missing RPC_URL}"; \
	: "$${CHAIN_ID:?Missing CHAIN_ID}"; \
	: "$${DEPLOYER_PRIVATE_KEY:?Missing DEPLOYER_PRIVATE_KEY}"; \
	[ "$$CHAIN_ID" = "11155111" ] || { echo "ERROR: Expected Sepolia CHAIN_ID=11155111"; exit 1; }; \
	ACTUAL_CHAIN_ID=$$(cast chain-id --rpc-url "$$RPC_URL"); \
	[ "$$ACTUAL_CHAIN_ID" = "11155111" ] || { echo "ERROR: RPC is connected to chain $$ACTUAL_CHAIN_ID, not Sepolia"; exit 1; }; \
	echo "Sepolia configuration verified."; \
	echo "Chain ID: $$ACTUAL_CHAIN_ID"; \
	echo "Deployer: $$(cast wallet address --private-key "$$DEPLOYER_PRIVATE_KEY")"

sepolia-dep:
	@set -eu; \
	set -a; . ./.env; set +a; \
	: "$${RPC_URL:?Missing RPC_URL}"; \
	: "$${CHAIN_ID:?Missing CHAIN_ID}"; \
	: "$${DEPLOYER_PRIVATE_KEY:?Missing DEPLOYER_PRIVATE_KEY}"; \
	: "$${ETHERSCAN_API_KEY:?Missing ETHERSCAN_API_KEY}"; \
	[ "$$CHAIN_ID" = "11155111" ] || { echo "ERROR: Expected Sepolia CHAIN_ID=11155111"; exit 1; }; \
	ACTUAL_CHAIN_ID=$$(cast chain-id --rpc-url "$$RPC_URL"); \
	[ "$$ACTUAL_CHAIN_ID" = "11155111" ] || { echo "ERROR: RPC is connected to chain $$ACTUAL_CHAIN_ID, not Sepolia"; exit 1; }; \
	echo "Deploying PayLink to Sepolia..."; \
	forge script script/DeployPayLink.s.sol:DeployPayLink \
		--rpc-url "$$RPC_URL" \
		--broadcast \
		--verify \
		--verifier etherscan \
		--etherscan-api-key "$$ETHERSCAN_API_KEY" \
		-vvv
