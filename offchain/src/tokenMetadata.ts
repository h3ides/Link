
import { Contract, type ContractRunner } from "ethers";

export interface TokenMetadata {
    name: string;
    symbol: string;
    decimals: number;
}

const ERC20_METADATA_ABI = [
    "function name() view returns (string)",
    "function symbol() view returns (string)",
    "function decimals() view returns (uint8)",
];

function validText(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

function validDecimals(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= 255
    );
}

export async function loadTokenMetadata(
    tokenAddress: string,
    runner: ContractRunner,
    fallback: TokenMetadata,
): Promise<TokenMetadata> {
    const token = new Contract(
        tokenAddress,
        ERC20_METADATA_ABI,
        runner,
    );

    const [nameResult, symbolResult, decimalsResult] =
        await Promise.all([
            token.getFunction("name").staticCall().catch(() => undefined),
            token.getFunction("symbol").staticCall().catch(() => undefined),
            token.getFunction("decimals").staticCall().catch(() => undefined),
        ]);

    const decimals = Number(decimalsResult);

    return {
        name: validText(nameResult)
            ? nameResult.trim()
            : fallback.name,

        symbol: validText(symbolResult)
            ? symbolResult.trim()
            : fallback.symbol,

        decimals: validDecimals(decimals)
            ? decimals
            : fallback.decimals,
    };
}
