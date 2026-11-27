// Deployment sync tests: verifies scripts/sync-deployment.mjs propagates one
// Foundry deployment sheet into frontend/lib/deployment.json, root .env (without
// touching or printing secrets), backend/config.yaml, and backend/config.hosted.yaml,
// and verifies frontend/lib/chain.ts falls back to DeploymentSheet when env vars
// are unset while always letting explicit NEXT_PUBLIC_* env vars win.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  findEscrowAddress,
  getChainId,
  getEscrowAddress,
  getMockSwapRate,
  getPayTokenAddress,
  getQuoterAddress,
  getSwapRouterAddress,
  type DeploymentSheet,
} from "../lib/chain";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SYNC_SCRIPT = path.join(REPO_ROOT, "scripts/sync-deployment.mjs");
const TEMPLATE_SRC = path.join(REPO_ROOT, "backend/config.template.yaml");

const ENV_KEYS = [
  "NEXT_PUBLIC_CHAIN_ID",
  "NEXT_PUBLIC_ESCROW_ADDRESS",
  "NEXT_PUBLIC_PAY_TOKEN_ADDRESS",
  "NEXT_PUBLIC_SWAP_ROUTER_ADDRESS",
  "NEXT_PUBLIC_QUOTER_ADDRESS",
  "NEXT_PUBLIC_MOCK_SWAP_RATE",
] as const;

let tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs = [];
  for (const key of ENV_KEYS) delete process.env[key];
});

describe("scripts/sync-deployment.mjs", () => {
  it("syncs deployments/base-sepolia.json to frontend, root .env, and backend configs without leaking secrets", () => {
    const root = mkdtempSync(path.join(tmpdir(), "okkots-sync-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "deployments"), { recursive: true });
    mkdirSync(path.join(root, "frontend/lib"), { recursive: true });
    mkdirSync(path.join(root, "backend"), { recursive: true });
    cpSync(TEMPLATE_SRC, path.join(root, "backend/config.template.yaml"));

    const escrow = "0x1234567890123456789012345678901234567890";
    const usdc = "0x2345678901234567890123456789012345678901";
    const router = "0x3456789012345678901234567890123456789012";
    const stock = "0x4567890123456789012345678901234567890123";
    const feed = "0x5678901234567890123456789012345678901234";
    const nft = "0x6789012345678901234567890123456789012345";
    const signer = "0x7890123456789012345678901234567890123456";

    writeFileSync(
      path.join(root, "deployments/base-sepolia.json"),
      JSON.stringify({
        chainId: 84532,
        startBlock: 19283746,
        escrow,
        usdc,
        swapRouter: router,
        stock,
        feed,
        nft,
        trustedSigner: signer,
      }),
    );
    writeFileSync(
      path.join(root, ".env"),
      [
        "SIGNER_PK=0xsecret_signer_key",
        "ENVIO_API_TOKEN=tok_secret_envio",
        "NEXT_PUBLIC_RPC_URL=",
        "NEXT_PUBLIC_ESCROW_ADDRESS=0x0000000000000000000000000000000000000000",
        "",
      ].join("\n"),
    );

    const stdout = execFileSync("node", [SYNC_SCRIPT, "--root", root, "base-sepolia"], {
      encoding: "utf8",
    });

    expect(stdout).not.toContain("0xsecret_signer_key");
    expect(stdout).not.toContain("tok_secret_envio");

    const sheet = JSON.parse(
      readFileSync(path.join(root, "frontend/lib/deployment.json"), "utf8"),
    ) as DeploymentSheet;
    expect(sheet.deployed).toBe(true);
    expect(sheet.chainId).toBe(84532);
    expect(sheet.startBlock).toBe(19283746);
    expect(sheet.mockSwapRate).toBe("1");
    expect(sheet.contracts.escrow).toBe(escrow);
    expect(sheet.contracts.usdc).toBe(usdc);
    expect(sheet.contracts.swapRouter).toBe(router);

    const envOut = readFileSync(path.join(root, ".env"), "utf8");
    expect(envOut).toContain("SIGNER_PK=0xsecret_signer_key");
    expect(envOut).toContain("ENVIO_API_TOKEN=tok_secret_envio");
    expect(envOut).toContain("NEXT_PUBLIC_RPC_URL=https://sepolia.base.org");
    expect(envOut).toContain(`NEXT_PUBLIC_ESCROW_ADDRESS=${escrow}`);
    expect(envOut).toContain(`NEXT_PUBLIC_PAY_TOKEN_ADDRESS=${usdc}`);
    expect(envOut).toContain(`NEXT_PUBLIC_SWAP_ROUTER_ADDRESS=${router}`);
    expect(envOut).toContain("NEXT_PUBLIC_MOCK_SWAP_RATE=1");
    expect(envOut).toContain("START_BLOCK=19283746");

    const localCfg = readFileSync(path.join(root, "backend/config.yaml"), "utf8");
    const hostedCfg = readFileSync(path.join(root, "backend/config.hosted.yaml"), "utf8");
    for (const cfg of [localCfg, hostedCfg]) {
      expect(cfg).toContain("- id: 84532");
      expect(cfg).toContain("start_block: 19283746");
      expect(cfg).toContain(`address: "${escrow.toLowerCase()}"`);
      expect(cfg).toContain("url: https://sepolia.base.org");
    }
    expect(hostedCfg).toContain("Envio Cloud");
  });
});

describe("chain deployment fallback", () => {
  const sheet: DeploymentSheet = {
    deployed: true,
    chainId: 84532,
    startBlock: 123,
    mockSwapRate: "1",
    contracts: {
      escrow: `0x${"1".repeat(40)}`,
      usdc: `0x${"2".repeat(40)}`,
      swapRouter: `0x${"3".repeat(40)}`,
      quoter: `0x${"4".repeat(40)}`,
    },
  };

  it("reads addresses from the synced DeploymentSheet when env vars are unset", () => {
    expect(getChainId(sheet)).toBe(84532);
    expect(findEscrowAddress(sheet)).toBe(sheet.contracts.escrow);
    expect(getEscrowAddress(sheet)).toBe(sheet.contracts.escrow);
    expect(getPayTokenAddress(sheet)).toBe(sheet.contracts.usdc);
    expect(getSwapRouterAddress(sheet)).toBe(sheet.contracts.swapRouter);
    expect(getQuoterAddress(sheet)).toBe(sheet.contracts.quoter);
    expect(getMockSwapRate(sheet)).toBe("1");
  });

  it("lets explicit NEXT_PUBLIC_* env vars override the deployment sheet", () => {
    const overrideEscrow = `0x${"9".repeat(40)}` as const;
    process.env.NEXT_PUBLIC_CHAIN_ID = "8453";
    process.env.NEXT_PUBLIC_ESCROW_ADDRESS = overrideEscrow;
    process.env.NEXT_PUBLIC_MOCK_SWAP_RATE = "2";
    expect(getChainId(sheet)).toBe(8453);
    expect(getEscrowAddress(sheet)).toBe(overrideEscrow);
    expect(getMockSwapRate(sheet)).toBe("2");
  });
});
