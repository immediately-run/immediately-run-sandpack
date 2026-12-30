/**
 * @jest-environment jsdom
 */
import { SandpackFS } from "@immediately-run/sandpack-client";
import { renderHook, act, waitFor } from "@testing-library/react";

import { createSandpackFS } from "../../utils/createSandpackFS";
import { useFiles } from "./useFiles";

/**
 * Helper: wait for the async fs init to land and `isLoading` to flip false.
 */
async function waitForReady<T extends { isLoading: boolean }>(
  get: () => T,
): Promise<void> {
  await waitFor(() => expect(get().isLoading).toBe(false));
}

describe(useFiles, () => {
  it("exposes the visible file once initialized", async () => {
    const fs = await createSandpackFS({ template: "vanilla" });
    const { result } = renderHook(() => useFiles({ fs }));

    await waitForReady(() => result.current[0]);

    expect(result.current[0].activeFile).toBeTruthy();
    expect(result.current[0].fileList.length).toBeGreaterThan(0);
    fs.dispose();
  });

  it("adds a new file", async () => {
    const fs = await createSandpackFS({ template: "vanilla" });
    const { result } = renderHook(() => useFiles({ fs }));
    await waitForReady(() => result.current[0]);

    await act(async () => {
      await result.current[1].addFile("/App.js", "new-content");
    });

    await waitFor(() =>
      expect(result.current[0].fileList).toContain("/App.js"),
    );
    expect(await result.current[0].fs.readFile("/App.js")).toBe("new-content");
    fs.dispose();
  });

  it("deletes a file", async () => {
    const fs = await createSandpackFS({ template: "vanilla" });
    const { result } = renderHook(() => useFiles({ fs }));
    await waitForReady(() => result.current[0]);

    expect(result.current[0].fileList).toContain("/index.js");

    await act(async () => {
      await result.current[1].deleteFile("/index.js");
    });

    await waitFor(() =>
      expect(result.current[0].fileList).not.toContain("/index.js"),
    );
    fs.dispose();
  });

  it("deletes the activeFile and set the following visibleFile as active", async () => {
    const fs = await createSandpackFS({
      template: "react",
    });
    const { result } = renderHook(() =>
      useFiles({
        fs,
        options: { activeFile: "/App.js", visibleFiles: ["/styles.css"] },
      }),
    );

    await waitForReady(() => result.current[0]);

    await act(async () => {
      await result.current[1].deleteFile("/App.js");
    });

    expect(result.current[0].activeFile).toBe("/styles.css");
    fs.dispose();
  });

  it("updates a file", async () => {
    const fs = await createSandpackFS({ template: "react" });
    const { result } = renderHook(() => useFiles({ fs }));
    await waitForReady(() => result.current[0]);

    await act(async () => {
      await result.current[1].updateFile("/App.js", "Foo");
    });

    expect(await result.current[0].fs.readFile("/App.js")).toBe("Foo");
    fs.dispose();
  });

  it("preserves per-file metadata on subsequent updates", async () => {
    const fs = await createSandpackFS({
      template: "react",
      files: {
        "/App.js": {
          code: "export default function App() { return <h1>Hello world</h1>}",
          readOnly: true,
        },
      },
    });

    const { result } = renderHook(() => useFiles({ fs }));

    await waitForReady(() => result.current[0]);

    await act(async () => {
      await result.current[1].updateFile("/App.js", "console.log(10)");
    });

    expect(await result.current[0].fs.readFile("/App.js")).toBe(
      "console.log(10)",
    );
    expect(result.current[0].fs.getMetadata("/App.js")).toEqual({
      readOnly: true,
    });
    fs.dispose();
  }, 10000);
});

describe("the file list follows changes without listing the tree (IR-430)", () => {
  const setup = async () => {
    // The changes go straight to the store, as an app's do; the guard reports that.
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const fs = await createSandpackFS({
      template: "vanilla",
      files: { "/lib/a.js": "a", "/lib/deep/b.js": "b", "/lib2/c.js": "c" },
    });
    const { result, unmount } = renderHook(() => useFiles({ fs }));
    await waitForReady(() => result.current[0]);
    const store = fs.fsContext.fs.promises;
    const list = jest.spyOn(fs, "list");
    const readdir = jest.spyOn(store, "readdir");
    /** Make a change, report its paths as the host does, wait for a new list. */
    const change = async (run: () => Promise<unknown>, paths: string[]) => {
      const before = result.current[0].fileList;
      await act(async () => {
        await run();
        paths.forEach((path) => fs.handleRemoteChange(path));
      });
      await waitFor(() => expect(result.current[0].fileList).not.toBe(before));
    };
    const expectNoWalk = () => {
      expect(list.mock.calls.filter(([path]) => path === undefined)).toEqual(
        [],
      );
      expect(readdir.mock.calls.filter(([path]) => path === "/")).toEqual([]);
      list.mockRestore();
    };
    return { fs, store, result, change, expectNoWalk, unmount };
  };

  afterEach(() => jest.restoreAllMocks());

  type Store = Awaited<ReturnType<typeof setup>>["store"];
  const cases: Array<[string, (store: Store) => Promise<unknown>, string[]]> = [
    ["a save", (s) => s.writeFile("/lib/a.js", "new"), ["/lib/a.js"]],
    ["a new file", (s) => s.writeFile("/lib/n.js", "n"), ["/lib/n.js"]],
    [
      "a link",
      (s) => s.link("/lib/a.js", "/lib2/l.js"),
      ["/lib/a.js", "/lib2/l.js"],
    ],
    [
      "a renamed file",
      (s) => s.rename("/lib/a.js", "/lib2/r.js"),
      ["/lib/a.js", "/lib2/r.js"],
    ],
    ["a deleted file", (s) => s.unlink("/lib/a.js"), ["/lib/a.js"]],
    ["a renamed folder", (s) => s.rename("/lib", "/moved"), ["/lib", "/moved"]],
    [
      "a deleted folder",
      (s) => s.rm("/lib", { recursive: true, force: true }),
      ["/lib"],
    ],
    [
      "a folder in the place of a file",
      async (s) => {
        await s.unlink("/lib/a.js");
        await s.mkdir("/lib/a.js");
        await s.writeFile("/lib/a.js/in.js", "in");
      },
      ["/lib/a.js"],
    ],
    [
      "a file in the place of a folder",
      async (s) => {
        await s.rm("/lib", { recursive: true, force: true });
        await s.writeFile("/lib", "file");
      },
      ["/lib"],
    ],
  ];

  it.each(cases)("after %s", async (_name, run, paths) => {
    const { fs, store, result, change, expectNoWalk } = await setup();
    await change(() => run(store), paths);
    expectNoWalk();
    expect(result.current[0].fileList).toEqual(await fs.list());
    expect(result.current[0].fileList).toContain("/lib2/c.js");
    fs.dispose();
  });

  it("handles 20 changes in a row, without waiting for the list", async () => {
    const { fs, store, result, expectNoWalk } = await setup();
    await act(async () => {
      for (let i = 0; i < 20; i++) {
        const path = `/many/${i % 3}/${i}.js`;
        await store.mkdir(`/many/${i % 3}`, { recursive: true });
        await store.writeFile(path, "x");
        fs.handleRemoteChange(path);
        if (i % 4 === 0) {
          await store.unlink(path);
          fs.handleRemoteChange(path);
        }
      }
    });
    await waitFor(() =>
      expect(
        result.current[0].fileList.filter((p) => p.startsWith("/many/")),
      ).toHaveLength(15),
    );
    expectNoWalk();
    expect(result.current[0].fileList).toEqual(await fs.list());
    fs.dispose();
  });

  it("doesn't miss a change during the first listing", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const fs = await createSandpackFS({ template: "vanilla" });
    const real = fs.list.bind(fs);
    jest.spyOn(fs, "list").mockImplementationOnce(async () => {
      const paths = await real();
      await fs.writeFile("/late.js", "late");
      return paths;
    });
    const { result } = renderHook(() => useFiles({ fs }));
    await waitFor(() =>
      expect(result.current[0].fileList).toContain("/late.js"),
    );
    expect(result.current[0].isLoading).toBe(false);
    fs.dispose();
  });

  it.each(["/", "", "/lib/../lib/n.js", "/lib//n.js", "/lib/"])(
    "lists the tree when the path is unclear: '%s'",
    async (path) => {
      const { fs, store, result, change } = await setup();
      await change(() => store.writeFile("/lib/n.js", "n"), [path]);
      expect(result.current[0].fileList).toEqual(await fs.list());
      expect(result.current[0].fileList).toContain("/lib/n.js");
      fs.dispose();
    },
  );

  it("lists the tree when a path can't be read", async () => {
    const { fs, store, result, change } = await setup();
    const refused = Object.assign(new Error("refused"), { code: "EIO" });
    await change(async () => {
      await store.writeFile("/lib/n.js", "n");
      jest.spyOn(store, "stat").mockRejectedValueOnce(refused);
    }, ["/lib/n.js"]);
    expect(result.current[0].fileList).toContain("/lib/n.js");
    fs.dispose();
  });

  describe("lists the whole tree once it is quiet", () => {
    const later = (ms: number) =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      });
    const wholeTree = (list: jest.SpyInstance) =>
      list.mock.calls.filter(([path]) => path === undefined).length;

    it("and then has a change that nobody reported", async () => {
      const { fs, store, result, change } = await setup();
      await store.writeFile("/lib2/unreported.js", "x");
      await store.unlink("/lib/a.js");
      await change(() => store.writeFile("/lib2/c.js", "new"), ["/lib2/c.js"]);
      expect(result.current[0].fileList).toContain("/lib/a.js");

      await later(1200);
      expect(result.current[0].fileList).toContain("/lib2/unreported.js");
      expect(result.current[0].fileList).not.toContain("/lib/a.js");
      expect(result.current[0].fileList).toEqual(await fs.list());
      fs.dispose();
    });

    it("and then has what is behind a link", async () => {
      const { fs, store, result, change } = await setup();
      await change(() => store.symlink("/lib", "/link"), ["/link"]);
      await change(() => store.writeFile("/lib/n.js", "n"), ["/lib/n.js"]);
      await later(1200);
      expect(result.current[0].fileList).toContain("/link/n.js");
      fs.dispose();
    });

    it("once for many changes, and not during them", async () => {
      const { fs } = await setup();
      const list = jest.spyOn(fs, "list");
      for (let i = 0; i < 8; i++) {
        fs.handleRemoteChange("/lib/a.js");
        await later(200);
      }
      expect(wholeTree(list)).toBe(0);
      await later(1200);
      expect(wholeTree(list)).toBe(1);
      await later(1200);
      expect(wholeTree(list)).toBe(1);
      fs.dispose();
    });

    it("keeps the same array when nothing is different", async () => {
      const { fs, store, result, change } = await setup();
      await change(() => store.writeFile("/lib/n.js", "n"), ["/lib/n.js"]);
      const before = result.current[0].fileList;
      await later(1200);
      expect(result.current[0].fileList).toBe(before);
      fs.dispose();
    });

    it("doesn't let an old listing undo a change", async () => {
      const { fs, store, result, change } = await setup();
      const real = SandpackFS.prototype.list.bind(fs);
      let slow: Promise<unknown> | undefined;
      await change(() => store.writeFile("/lib/n.js", "n"), ["/lib/n.js"]);
      jest.spyOn(fs, "list").mockImplementation(async (path) => {
        const paths = await real(path);
        if (path !== undefined || slow) return paths;
        slow = new Promise((resolve) => setTimeout(resolve, 300));
        await slow;
        return paths;
      });
      await waitFor(() => expect(slow).toBeDefined(), { timeout: 1500 });
      await change(() => store.writeFile("/lib/m.js", "m"), ["/lib/m.js"]);
      await later(500);
      expect(result.current[0].fileList).toContain("/lib/m.js");
      fs.dispose();
    });

    it("not after the component is gone", async () => {
      const { fs, store, change, unmount } = await setup();
      const list = jest.spyOn(fs, "list");
      await change(() => store.writeFile("/lib/n.js", "n"), ["/lib/n.js"]);
      unmount();
      await later(1200);
      expect(wholeTree(list)).toBe(0);
      fs.dispose();
    });
  });
});
