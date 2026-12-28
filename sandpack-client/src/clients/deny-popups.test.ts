/**
 * @jest-environment jsdom
 */

import { TextDecoder, TextEncoder } from "util";

import type { SandboxSetup } from "../types";

import { loadSandpackClient } from ".";

// Which client applies `denyPopups`. The flags themselves are tested in
// iframe-factory.test.ts.

// The static client's server, which needs a browser. The flags are set before it starts.
jest.mock("static-browser-server", () => ({
  PreviewController: class {
    initPreview = () => new Promise(() => undefined);
    reset = () => undefined;
  },
}));

// Only a build makes this file, and the tests run without one.
jest.mock("../inject-scripts/dist/consoleHook.js", () => "", { virtual: true });

// The node client imports a `./resize.js` that only a build resolves.
jest.mock("./node/inject-scripts", () => ({ injectScriptToIframe: jest.fn() }));

// jsdom has neither, and the clients' filesystem needs both when they load.
Object.assign(globalThis, { TextDecoder, TextEncoder });

const fs = {
  readFile: async () => "{}",
  readAll: async () => ({}),
  list: async () => [],
  subscribe: () => () => undefined,
} as unknown as SandboxSetup["fs"];

const flagsOf = (iframe: HTMLIFrameElement): string[] =>
  (iframe.getAttribute("sandbox") ?? "").split(" ");

beforeEach(() => {
  document.body.replaceChildren();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe.each(["parcel", "static"] as const)("the %s client", (template) => {
  it.each([
    ["an iframe of the host", () => document.createElement("iframe")],
    ["a selector", () => "#mount"],
  ])("leaves the popup flags out for %s", async (_name, target) => {
    for (const denyPopups of [undefined, true]) {
      document.body.innerHTML = '<div><div id="mount"></div></div>';
      const selector = target();
      if (typeof selector !== "string") document.body.append(selector);
      const client = await loadSandpackClient(
        selector,
        { fs, template },
        { bundlerURL: "https://bundler.test/", denyPopups },
      );
      const flags = flagsOf(client.iframe);
      expect(flags).toContain("allow-scripts");
      expect(flags.includes("allow-popups")).toBe(!denyPopups);
      expect(flags.includes("allow-presentation")).toBe(!denyPopups);
      client.destroy();
    }
  });
});

it("the node client refuses the option, because its frames have no sandbox", async () => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  await expect(
    loadSandpackClient(iframe, { fs, template: "node" }, { denyPopups: true }),
  ).rejects.toThrow(/denyPopups/);
  expect(document.querySelectorAll("iframe")).toHaveLength(1);
});
