import { createSignal, createEffect, For, Show, onCleanup } from "solid-js";
import { backend, isTauri } from "../backend";
import { graphMeta } from "../graphSession";
import { bindingOwner } from "../owned";
import type { FastSyncConnection, FastSyncInspection, FastSyncList } from "../fastSync";
import { Field } from "./settingsField";

/** Experimental, session-only settings. No token in settings or graph. */
export function FastSyncSetting() {
  const [server, setServer] = createSignal("");
  const [vault, setVault] = createSignal("");
  const [token, setToken] = createSignal("");
  const [list, setList] = createSignal<FastSyncList>();
  const [inspection, setInspection] = createSignal<FastSyncInspection>();
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal("");
  let alive = true;
  let revision = 0;
  let previewOwner = () => false;
  onCleanup(() => { alive = false; setToken(""); });
  const connection = (): FastSyncConnection => ({ server: server().trim(), vault: vault().trim(), token: token().trim() });
  const ready = () => !!server().trim() && !!vault().trim() && !!token().trim() && !busy();
  function reset() { revision++; previewOwner = () => false; setList(undefined); setInspection(undefined); setStatus(""); }
  createEffect(() => { graphMeta()?.root; reset(); setToken(""); });
  async function run<T>(call: () => Promise<T>, consume: (result: T) => void) {
    if (!ready()) return;
    const version = revision;
    const owns = bindingOwner(() => alive && revision === version);
    setBusy(true); setStatus("");
    try {
      const result = await call();
      if (owns()) consume(result);
    } catch (error) {
      if (owns()) setStatus(String(error));
    } finally {
      if (alive) setBusy(false);
    }
  }
  const load = (page: number) => {
    setInspection(undefined);
    const api = backend();
    if (api.fastSyncList) void run(() => api.fastSyncList!(connection(), page), setList);
  };
  const inspect = (path: string) => {
    setInspection(undefined);
    const api = backend();
    if (api.fastSyncInspect) void run(() => api.fastSyncInspect!(connection(), path), result => {
      previewOwner = bindingOwner(() => alive); setInspection(result);
    });
  };
  const importNote = (note: FastSyncInspection) => {
    const api = backend();
    if (!previewOwner()) { reset(); return; }
    if (note.outcome === "remote-only" && api.fastSyncImport) {
      void run(() => api.fastSyncImport!(connection(), note), () => {
        setInspection(undefined);
        setStatus("Imported. Existing pages were not overwritten.");
      });
    }
  };
  return <Show when={isTauri()}>
    <Field label="Tine Fast Sync (experimental)" hint={<>
      <p>Connect to an existing Fast Note Sync server. Preview Markdown notes and import individual missing pages. No automatic sync, upload, overwrite or delete yet. Credentials are kept only while this panel is open.</p>
      <p>In Fast Note Sync, create a dedicated API token: protocol REST, client TineFastSync, note read (note_r), and access to the selected Vault. Do not reuse a client-bound Obsidian token.</p>
      <div style={{ display: "grid", gap: "8px", "max-width": "100%" }}>
        <label>HTTPS server <input class="settings-input" style={{ width: "100%" }} value={server()} disabled={busy()} placeholder="https://nas.example" onInput={e => { setServer(e.currentTarget.value); reset(); }} /></label>
        <label>Vault <input class="settings-input" style={{ width: "100%" }} value={vault()} disabled={busy()} onInput={e => { setVault(e.currentTarget.value); reset(); }} /></label>
        <label>REST-enabled token <input class="settings-input" style={{ width: "100%" }} type="password" autocomplete="off" value={token()} disabled={busy()} onInput={e => { setToken(e.currentTarget.value); reset(); }} /></label>
        <button class="settings-btn" disabled={!ready()} onClick={() => load(1)}>{busy() ? "Working…" : "Connect and list notes"}</button>
        <Show when={list()}>{data => <>
          <div>Server notes: {data().total}; page {data().page}/{data().pages}. Unsafe or unsupported paths are omitted.</div>
          <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
            <button class="settings-btn" disabled={!ready() || data().page <= 1} onClick={() => load(data().page - 1)}>Previous</button>
            <button class="settings-btn" disabled={!ready() || data().page >= data().pages} onClick={() => load(data().page + 1)}>Next</button>
          </div>
          <div style={{ "max-height": "280px", overflow: "auto" }}>
            <For each={data().notes}>{note => <div style={{ display: "flex", gap: "8px", "align-items": "center", "justify-content": "space-between", padding: "4px 0" }}>
              <span style={{ "overflow-wrap": "anywhere", "min-width": "0" }}>{note.path}</span>
              <button class="settings-btn" disabled={!ready()} onClick={() => inspect(note.path)}>Inspect</button>
            </div>}</For>
          </div>
        </>}</Show>
        <Show when={inspection()}>{note => <div role="status" style={{ "overflow-wrap": "anywhere" }}>
          <strong>{note().path}</strong>
          <p>{note().outcome === "identical" ? "Already identical" : note().outcome === "remote-only" ? "Remote only. Safe import can be attempted." : "Content differs. Conflict: no changes made."} ({note().remote_bytes} bytes)</p>
          <Show when={note().outcome === "remote-only"}>
            <button class="settings-btn" disabled={!ready()} onClick={() => importNote(note())}>Import missing note</button>
          </Show>
        </div>}</Show>
        <Show when={status()}><p role="status">{status()}</p></Show>
      </div>
    </>}>
      <span>Preview</span>
    </Field>
  </Show>;
}
