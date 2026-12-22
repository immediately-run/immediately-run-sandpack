/**
 * The manifest the client puts on `register-frame`: the repo's own package.json when it
 * has one, a generated one only when it has none. `computeInitConfig` is private and its
 * class boots an iframe, so the real method is called on a minimal receiver.
 */
import { SandpackFS } from "../../fs/SandpackFS";
import type { ClientOptions } from "../../types";

import { SandpackRuntime } from "./index";
import { IFrameProtocol } from "./iframe-protocol";

const noPort = (): Promise<MessagePort> =>
  Promise.resolve(undefined as unknown as MessagePort);

const fsWith = (files: Record<string, string>): Promise<SandpackFS> =>
  SandpackFS.fromFiles(
    Object.fromEntries(
      Object.entries(files).map(([path, code]) => [path, { code }]),
    ),
    {},
    noPort,
  );

type Config = Record<string, unknown> & {
  packageJSON?: Record<string, unknown>;
};

const configFor = (
  fs: SandpackFS,
  setup: Record<string, unknown> = {},
  options: ClientOptions = {},
): Promise<Config> =>
  (
    SandpackRuntime.prototype as unknown as {
      computeInitConfig: () => Promise<Config>;
    }
  ).computeInitConfig.call({
    sandboxSetup: { fs, ...setup },
    options,
  } as never);

const REPO_PKG = {
  name: "repo",
  main: "src/main.tsx",
  module: "src/mod.ts",
  dependencies: { react: "^18.0.0" },
  peerDependencies: { "@immediately-run/sdk": "^0.93.0" },
  "immediately.run": { render: "app" },
};

/** Fail every fs call on /package.json as a lost transport would. */
const breakManifest = (fs: SandpackFS): void => {
  const p = fs.fsContext.fs.promises as unknown as Record<
    string,
    (path: string, ...rest: unknown[]) => Promise<unknown>
  >;
  (["stat", "readFile"] as const).forEach((method) => {
    const real = p[method].bind(p);
    jest.spyOn(p, method).mockImplementation((path, ...rest) => {
      if (path === "/package.json") {
        return Promise.reject(
          Object.assign(new Error("EIO: transport lost"), { code: "EIO" }),
        );
      }
      return real(path, ...rest);
    });
  });
};

let errorSpy: jest.SpyInstance;
beforeEach(() => {
  errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe("a repo that has a package.json", () => {
  it("is delivered verbatim, every field", async () => {
    const fs = await fsWith({ "/package.json": JSON.stringify(REPO_PKG) });
    expect((await configFor(fs)).packageJSON).toEqual(REPO_PKG);
  });

  it("is not merged with the setup's dependencies or entry", async () => {
    const fs = await fsWith({ "/package.json": JSON.stringify(REPO_PKG) });
    const config = await configFor(fs, {
      dependencies: { lodash: "*" },
      devDependencies: { jest: "*" },
      entry: "/other.js",
    });
    expect(config.packageJSON).toEqual(REPO_PKG);
  });

  it("delivers the current text after an edit, not the first one read", async () => {
    const fs = await fsWith({ "/package.json": JSON.stringify(REPO_PKG) });
    await configFor(fs);
    await fs.writeFile("/package.json", '{"name":"edited"}');
    expect((await configFor(fs)).packageJSON).toEqual({ name: "edited" });
  });

  it("is left byte-identical in the filesystem", async () => {
    const text = JSON.stringify(REPO_PKG, null, 4);
    const fs = await fsWith({ "/package.json": text });
    const onChange = jest.fn();
    fs.onChange(onChange);
    await configFor(fs, { dependencies: { lodash: "*" }, entry: "/x.js" });
    expect(await fs.readFile("/package.json")).toBe(text);
    expect(onChange).not.toHaveBeenCalled();
  });

  // Known defects: `exists()` answers false for any error, and a parse failure keeps the
  // generated manifest, so both replace the repo's own one.
  it.failing(
    "a failed read is not replaced by a generated manifest",
    async () => {
      const fs = await fsWith({ "/package.json": JSON.stringify(REPO_PKG) });
      breakManifest(fs);
      const config = await configFor(fs).catch(() => undefined);
      expect(config?.packageJSON?.name).not.toBe("sandpack-project");
    },
  );

  it.failing(
    "text that does not parse is not replaced by a generated manifest",
    async () => {
      const fs = await fsWith({ "/package.json": "{ not json" });
      const config = await configFor(fs).catch(() => undefined);
      expect(config?.packageJSON?.name).not.toBe("sandpack-project");
    },
  );

  it("text that does not parse is reported", async () => {
    const fs = await fsWith({ "/package.json": "{ not json" });
    await configFor(fs).catch(() => undefined);
    expect(String(errorSpy.mock.calls[0]?.[0])).toContain("package.json");
  });
});

describe("a repo with no package.json", () => {
  it("gets a generated manifest from the setup", async () => {
    const fs = await fsWith({ "/README.md": "# notes" });
    const config = await configFor(fs, {
      dependencies: { react: "^19.0.0" },
      devDependencies: { typescript: "^5.0.0" },
      entry: "/index.tsx",
    });
    expect(config.packageJSON).toEqual({
      name: "sandpack-project",
      main: "/index.tsx",
      dependencies: { react: "^19.0.0" },
      devDependencies: { typescript: "^5.0.0" },
    });
  });

  it("the generated manifest is never written to the filesystem", async () => {
    const fs = await fsWith({ "/README.md": "# notes" });
    const before = await fs.list();
    const onChange = jest.fn();
    fs.onChange(onChange);
    await configFor(fs);
    expect(await fs.list()).toEqual(before);
    expect(await fs.exists("/package.json")).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a nested package.json is not taken for the root one", async () => {
    const fs = await fsWith({ "/pkg/package.json": JSON.stringify(REPO_PKG) });
    expect((await configFor(fs)).packageJSON?.name).toBe("sandpack-project");
  });
});

it("register-frame sends packageJSON and the entire filesystem snapshot in one message", async () => {
  const fs = await fsWith({ "/package.json": JSON.stringify(REPO_PKG) });
  const fsSnapshot = [
    { path: "/app/src/main.ts", content: "export default 42;" },
    { path: "/app/pkg.msgpack", content: new Uint8Array([1, 2, 3]) },
  ];
  const config = await configFor(fs, {}, { fsSnapshot });
  const postMessage = jest.fn();
  const frame = { contentWindow: { postMessage } };
  // `register` reads `document.location` and zenfs needs node's TextEncoder, which jsdom
  // lacks: stub the two globals the protocol touches.
  const g = globalThis as Record<string, unknown>;
  g.document = { location: { origin: "https://host.test" } };
  g.window = { addEventListener: () => undefined };
  try {
    new IFrameProtocol(frame as unknown as HTMLIFrameElement, "*").register(
      undefined,
      config,
    );
  } finally {
    delete g.document;
    delete g.window;
  }
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(postMessage.mock.calls[0][0]).toMatchObject({
    type: "register-frame",
    ...config,
  });
  expect(postMessage.mock.calls[0][0].packageJSON).toEqual(REPO_PKG);
  expect(postMessage.mock.calls[0][0].fsSnapshot).toEqual(fsSnapshot);
});
