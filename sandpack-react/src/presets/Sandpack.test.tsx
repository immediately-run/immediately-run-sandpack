/**
 * @jest-environment jsdom
 */

/* eslint-disable @typescript-eslint/no-var-requires */
import { loadSandpackClient } from "@immediately-run/sandpack-client";
import type { SandpackFS } from "@immediately-run/sandpack-client";
import { render, waitFor } from "@testing-library/react";
import React from "react";
import { renderToString } from "react-dom/server";

import { Sandpack } from "../";
import { createSandpackFS } from "../utils/createSandpackFS";

jest.mock("@immediately-run/sandpack-client", () => {
  const actual = jest.requireActual("@immediately-run/sandpack-client");
  return {
    __esModule: true,
    ...actual,
    loadSandpackClient: jest.fn(actual.loadSandpackClient),
  };
});

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
global.document = { self: window };

describe("Sandpack", () => {
  let fs: SandpackFS;

  beforeAll(async () => {
    fs = await createSandpackFS({ template: "vanilla" });
  });

  afterAll(() => {
    fs.dispose();
  });

  it("renders on a server without crashing", () => {
    const renderOnServer = (): string =>
      renderToString(<Sandpack fs={fs} options={{ id: "test" }} />);
    expect(renderOnServer).not.toThrow();
  });

  it.each([true, undefined])("forwards denyPopups=%s", async (denyPopups) => {
    const loadSpy = jest.mocked(loadSandpackClient);
    loadSpy.mockClear();
    // Only the options matter here, so no client is ever made.
    loadSpy.mockReturnValue(new Promise(() => undefined));
    const { unmount } = render(
      <Sandpack fs={fs} options={{ denyPopups, initMode: "immediate" }} />,
    );
    await waitFor(() => expect(loadSpy).toHaveBeenCalled());
    expect(loadSpy.mock.calls[0]?.[2]?.denyPopups).toBe(denyPopups);
    unmount();
  });
});
