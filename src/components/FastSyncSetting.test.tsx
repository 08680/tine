import { afterEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { FastSyncSetting } from "./FastSyncSetting";
const api = vi.hoisted(() => ({ fastSyncList: vi.fn(), fastSyncInspect: vi.fn(), fastSyncImport: vi.fn(), fastSyncSaveConfig: undefined as undefined | ReturnType<typeof vi.fn>, fastSyncLoadConfig: undefined as undefined | ReturnType<typeof vi.fn>, fastSyncForgetConfig: undefined as undefined | ReturnType<typeof vi.fn> }));
vi.mock("../backend", () => ({ isTauri: () => true, backend: () => api }));
vi.mock("../owned", () => ({ bindingOwner: (live: () => boolean) => live }));
vi.mock("../graphSession", () => ({ graphMeta: () => ({ root: "/test" }) }));
afterEach(() => { api.fastSyncSaveConfig = undefined; api.fastSyncLoadConfig = undefined; api.fastSyncForgetConfig = undefined; vi.resetAllMocks(); document.body.innerHTML = ""; });
const connection = { server: "https://nas.example", vault: "Test", token: "test-token" };
function mount(fill = true) {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <FastSyncSetting />, root);
  const inputs = root.querySelectorAll("input");
  if (fill) for (const [i,value] of [connection.server,connection.vault,connection.token].entries()) {
    inputs[i].value=value;
    inputs[i].dispatchEvent(new Event("input",{bubbles:true}));
  }
  const button=(text:string) => [...root.querySelectorAll("button")].find(b=>b.textContent===text);
  return {root,dispose,button};
}
const fixture = { notes: [{path:"pages/test.md",pathHash:"123",version:1,size:5,mtime:1}], page:1,pages:1,total:1 };
it("lists and inspects, then explicitly imports only a missing page",async()=>{
  api.fastSyncList.mockResolvedValue(fixture);
  const note={path:"pages/test.md",outcome:"remote-only",version:1,fingerprint:"abc",remote_bytes:5};
  api.fastSyncInspect.mockResolvedValue(note);
  api.fastSyncImport.mockResolvedValue(undefined);
  const {root,dispose,button}=mount();
  try {
    button("Connect and list notes")!.click();
    await vi.waitFor(()=>expect(button("Inspect")).toBeDefined());
    expect(api.fastSyncList).toHaveBeenCalledWith(connection,1);
    button("Inspect")!.click();
    await vi.waitFor(()=>expect(button("Import missing note")).toBeDefined());
    expect(api.fastSyncImport).not.toHaveBeenCalled();
    button("Import missing note")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("Imported."));
    expect(api.fastSyncImport).toHaveBeenCalledWith(connection,note);
  } finally {dispose();}
});
it("a conflicting page has no import action",async()=>{
  api.fastSyncList.mockResolvedValue(fixture);
  api.fastSyncInspect.mockResolvedValue({path:"pages/test.md",outcome:"conflict",version:1,fingerprint:"abc",remote_bytes:5});
  const {root,dispose,button}=mount();
  try {
    button("Connect and list notes")!.click();
    await vi.waitFor(()=>expect(button("Inspect")).toBeDefined());
    button("Inspect")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("Conflict"));
    expect(button("Import missing note")).toBeUndefined();
    expect(api.fastSyncImport).not.toHaveBeenCalled();
  } finally {dispose();}
});

it("scans a page without writes then imports only explicitly confirmed missing notes", async () => {
  const paths = ["pages/missing.md", "pages/conflict.md", "pages/same.md"];
  api.fastSyncList.mockResolvedValue({...fixture, notes: paths.map(path => ({...fixture.notes[0], path})), total:3});
  const results = paths.map((path,i) => ({path, outcome:["remote-only","conflict","identical"][i], version:1, fingerprint:"abc", remote_bytes:5}));
  api.fastSyncInspect.mockImplementation((_connection,path) => Promise.resolve(results.find(n=>n.path===path)));
  api.fastSyncImport.mockResolvedValue(undefined);
  const {root,dispose,button}=mount();
  try {
    button("Connect and list notes")!.click();
    await vi.waitFor(()=>expect(button("Scan this page (read-only)")).toBeDefined());
    button("Scan this page (read-only)")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("1 missing, 1 identical, 1 conflicts"));
    expect(api.fastSyncImport).not.toHaveBeenCalled();
    button("Import missing notes on this page")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("Imported 1/1 missing notes"));
    expect(api.fastSyncImport).toHaveBeenCalledExactlyOnceWith(connection,results[0]);
    expect(button("Import missing notes on this page")).toBeUndefined();
  } finally {dispose();}
});

it("stops batch import at first failure and requires re-scan", async () => {
  const paths = ["pages/one.md", "pages/two.md"];
  api.fastSyncList.mockResolvedValue({...fixture, notes: paths.map(path => ({...fixture.notes[0],path})),total:2});
  api.fastSyncInspect.mockImplementation((_connection,path) => Promise.resolve({path,outcome:"remote-only",version:1,fingerprint:"abc",remote_bytes:5}));
  api.fastSyncImport.mockRejectedValue(new Error("Local page is present"));
  const {root,dispose,button}=mount();
  try {
    button("Connect and list notes")!.click();
    await vi.waitFor(()=>expect(button("Scan this page (read-only)")).toBeDefined());
    button("Scan this page (read-only)")!.click();
    await vi.waitFor(()=>expect(button("Import missing notes on this page")).toBeDefined());
    button("Import missing notes on this page")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("Batch stopped after 0 confirmed imports"));
    expect(api.fastSyncImport).toHaveBeenCalledTimes(1);
    expect(button("Import missing notes on this page")).toBeUndefined();
  } finally {dispose();}
});

it("stops scanning when the panel closes before the next request", async () => {
  api.fastSyncList.mockResolvedValue({...fixture, notes: ["pages/one.md","pages/two.md"].map(path=>({...fixture.notes[0],path})),total:2});
  let finish!: (value: unknown) => void;
  api.fastSyncInspect.mockImplementation(()=>new Promise(resolve=>{ finish=resolve; }));
  const {dispose,button}=mount();
  button("Connect and list notes")!.click();
  await vi.waitFor(()=>expect(button("Scan this page (read-only)")).toBeDefined());
  button("Scan this page (read-only)")!.click();
  await vi.waitFor(()=>expect(api.fastSyncInspect).toHaveBeenCalledTimes(1));
  dispose();
  finish({path:"pages/one.md",outcome:"remote-only",version:1,fingerprint:"abc",remote_bytes:5});
  await Promise.resolve();
  expect(api.fastSyncInspect).toHaveBeenCalledTimes(1);
  expect(api.fastSyncImport).not.toHaveBeenCalled();
});

it("restores saved configuration and saves it only on explicit action", async () => {
  api.fastSyncLoadConfig = vi.fn().mockResolvedValue(connection);
  api.fastSyncSaveConfig = vi.fn().mockResolvedValue(true);
  api.fastSyncForgetConfig = vi.fn().mockResolvedValue(undefined);
  const {root,dispose,button}=mount(false);
  try {
    await vi.waitFor(()=>expect(root.querySelectorAll("input")[2].value).toBe(connection.token));
    expect(root.querySelectorAll("input")[0].value).toBe(connection.server);
    expect(api.fastSyncSaveConfig).not.toHaveBeenCalled();
    button("Save configuration")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("Configuration saved in macOS Keychain"));
    expect(api.fastSyncSaveConfig).toHaveBeenCalledWith(connection);
    button("Forget saved configuration")!.click();
    await vi.waitFor(()=>expect(root.textContent).toContain("Saved configuration removed"));
    expect(root.querySelectorAll("input")[2].value).toBe("");
    expect(root.querySelectorAll("input")[0].value).toBe("");
  } finally {dispose();}
});

it("clears a loaded token when the server address changes", async () => {
  api.fastSyncLoadConfig = vi.fn().mockResolvedValue(connection);
  const {root,dispose}=mount(false);
  try {
    const inputs = root.querySelectorAll("input");
    await vi.waitFor(()=>expect(inputs[2].value).toBe(connection.token));
    inputs[0].value = "https://another.example";
    inputs[0].dispatchEvent(new Event("input",{bubbles:true}));
    expect(inputs[2].value).toBe("");
    expect(api.fastSyncList).not.toHaveBeenCalled();
  } finally {dispose();}
});
