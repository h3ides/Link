import dotenv from "dotenv";
import { createPublicConfig } from "./publicConfig.js";

dotenv.config({
    path: "../.env",
    override: true,
});

function requiredSecret(name: string): string {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }

    return value;
}

export const serverConfig = Object.freeze({
    ...createPublicConfig(process.env),
    alicePrivateKey: requiredSecret("ALICE_PRIVATE_KEY"),
    bobPrivateKey: requiredSecret("BOB_PRIVATE_KEY"),
    relayerPrivateKey: requiredSecret("RELAYER_PRIVATE_KEY"),
});
