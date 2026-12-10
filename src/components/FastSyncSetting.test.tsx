import { afterEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { FastSyncSetting } from "./FastSyncSetting";
const api = vi.hoisted(() => ({ fastSyncList: vi.fn(), fastSyncInspect: vi.fn(), fastSyncImport: vi.fn() }));
vi.mock("../backend", () => ({ isTauri: () => true, backend: () => api }));
vi.mock("../owned", () => ({ bindingOwner: (live: () => boolean) => live }));
vi.mock("../graphSession", () => ({ graphMeta: () => ({ root: "/test" }) }));
afterEach(() => { vi.resetAllMocks(); document.body.innerHTML = ""; });
const connection = { server: "https://nas.example", vault: "Test", token: "test-token" };
function mount() {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <FastSyncSetting />, root);
  const inputs = root.querySelectorAll("input");
  for (const [i,value] of [connection.server,connection.vault,connection.token].entries()) {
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
