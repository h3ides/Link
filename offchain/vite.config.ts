
import { defineConfig, loadEnv } from "vite";


export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, "..", "");

    function required(name: string): string {
        const value = env[name]?.trim();

        if (!value) {
            throw new Error(`Missing ${name} in root .env`);
        }

        return value;
    }

    const proxyTarget = required("API_PROXY_TARGET");

    return {
        define: {
            "import.meta.env.VITE_RPC_URL":
                JSON.stringify(required("RPC_URL")),
            "import.meta.env.VITE_CHAIN_ID":
                JSON.stringify(required("CHAIN_ID")),
            "import.meta.env.VITE_PAYLINK_ADDRESS":
                JSON.stringify(required("PAYLINK_ADDRESS")),
            "import.meta.env.VITE_TOKEN_ADDRESS":
                JSON.stringify(required("TOKEN_ADDRESS")),
            "import.meta.env.VITE_PAYLINK_DEPLOYMENT_BLOCK":
                JSON.stringify(required("PAYLINK_DEPLOYMENT_BLOCK")),
            "import.meta.env.VITE_EXPLORER_TX_BASE_URL":
                JSON.stringify(required("EXPLORER_TX_BASE_URL")),

        },

        server: {
            proxy: {
                "/api": {
                    target: proxyTarget,
                    changeOrigin: false,
                },
            },
        },
    };
});

