import { createSignal, createEffect, For, Show, onCleanup } from "solid-js";
import { backend, isTauri } from "../backend";
import { graphMeta } from "../graphSession";
import { bindingOwner } from "../owned";
import type { FastSyncConnection, FastSyncInspection, FastSyncList } from "../fastSync";
import { Field } from "./settingsField";

/** Device-local configuration. macOS credentials use Keychain. */
export function FastSyncSetting() {
  const [server, setServer] = createSignal("");
  const [vault, setVault] = createSignal("");
  const [token, setToken] = createSignal("");
  const [list, setList] = createSignal<FastSyncList>();
  const [inspection, setInspection] = createSignal<FastSyncInspection>();
  const [batch, setBatch] = createSignal<FastSyncInspection[]>();
  const [batchProgress, setBatchProgress] = createSignal("");
  const [batchRunning, setBatchRunning] = createSignal(false);
  let stopBatch = false;
  let batchOwner = () => false;
  const [loadingConfig, setLoadingConfig] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal("");
  let alive = true;
  let revision = 0;
  let previewOwner = () => false;
  onCleanup(() => { alive = false; setToken(""); });
  const connection = (): FastSyncConnection => ({ server: server().trim(), vault: vault().trim(), token: token().trim() });
  const ready = () => !!server().trim() && !!vault().trim() && !!token().trim() && !busy() && !loadingConfig();
  function reset() { revision++; batchOwner = () => false; setBatch(undefined); setBatchProgress(""); previewOwner = () => false; setList(undefined); setInspection(undefined); setStatus(""); }
  createEffect(() => {
    const root = graphMeta()?.root;
    reset(); setServer(""); setVault(""); setToken("");
    const api = backend();
    if (!root || !api.fastSyncLoadConfig) { setLoadingConfig(false); return; }
    const version = revision;
    const owns = bindingOwner(() => alive && revision === version);
    setLoadingConfig(true);
    void api.fastSyncLoadConfig().then(saved => {
      if (owns() && saved) {
        setServer(saved.server); setVault(saved.vault); setToken(saved.token);
      }
    }).catch(error => {
      if (owns()) setStatus(String(error));
    }).finally(() => { if (owns()) setLoadingConfig(false); });
  });
  async function run<T>(call: () => Promise<T>, consume: (result: T) => void, requireConnection = true) {
    if (requireConnection ? !ready() : busy() || loadingConfig()) return;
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
    setInspection(undefined); setBatch(undefined); batchOwner = () => false; setBatchProgress("");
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
      setBatch(undefined); batchOwner = () => false;
      void run(() => api.fastSyncImport!(connection(), note), () => {
        setInspection(undefined);
        setStatus("Imported. Existing pages were not overwritten.");
      });
    }
  };
  function saveConfig() {
    const api = backend();
    if (api.fastSyncSaveConfig) void run(() => api.fastSyncSaveConfig!(connection()), savedToken =>
      setStatus(savedToken ? "Configuration saved in macOS Keychain." : "Server and Vault saved. Enter the token again next session."));
  }
  function forgetConfig() {
    const api = backend();
    if (api.fastSyncForgetConfig) void run(() => api.fastSyncForgetConfig!(), () => {
      reset(); setServer(""); setVault(""); setToken("");
      setStatus("Saved configuration removed from this device.");
    }, false);
  }
  async function scanPage() {
    const page = list();
    const api = backend();
    if (!ready() || !page || !api.fastSyncInspect) return;
    const conn = connection();
    const version = revision;
    const owns = bindingOwner(() => alive && revision === version);
    const paths = [...new Set(page.notes.map(note => note.path))].slice(0, 100);
    const results: FastSyncInspection[] = [];
    setBatch(undefined); batchOwner = () => false; setInspection(undefined);
    setBusy(true); setBatchRunning(true); stopBatch = false; setStatus("");
    try {
      for (const path of paths) {
        if (!owns() || stopBatch) return;
        setBatchProgress(`Scanning ${results.length + 1}/${paths.length}…`);
        const note = await api.fastSyncInspect(conn, path);
        if (!owns() || stopBatch) return;
        if (note.path !== path) throw new Error("Server returned another note path.");
        results.push(note);
      }
      if (owns() && !stopBatch) { batchOwner = owns; setBatch(results); }
    } catch (error) {
      if (owns()) setStatus(`Scan stopped: ${String(error)}. No notes were imported.`);
    } finally {
      if (owns()) setBatchProgress(stopBatch ? "Scan stopped. No notes were imported." : "");
      if (alive) { setBusy(false); setBatchRunning(false); }
    }
  }
  async function importBatch() {
    const results = batch();
    const api = backend();
    if (!ready() || !results || !batchOwner() || !api.fastSyncImport) return;
    const owns = batchOwner;
    const conn = connection();
    const candidates = results.filter(note => note.outcome === "remote-only");
    if (!candidates.length) return;
    setBatch(undefined); batchOwner = () => false; setInspection(undefined);
    setBusy(true); setBatchRunning(true); stopBatch = false; setStatus("");
    let imported = 0;
    try {
      for (const note of candidates) {
        if (!owns() || stopBatch) break;
        setBatchProgress(`Importing ${imported + 1}/${candidates.length}…`);
        // The native command re-fetches/version-checks and refuses replacing any page.
        await api.fastSyncImport(conn, note);
        imported++;
      }
      if (owns()) setStatus(`Imported ${imported}/${candidates.length} missing notes. ${stopBatch ? "Stopped by user. " : ""}Existing pages were not overwritten. Scan again before another import.`);
    } catch (error) {
      if (owns()) setStatus(`Batch stopped after ${imported} confirmed imports: ${String(error)}. Scan again before retrying.`);
    } finally {
      if (owns()) setBatchProgress("");
      if (alive) { setBusy(false); setBatchRunning(false); }
    }
  }
  return <Show when={isTauri()}>
    <Field label="Tine Fast Sync (experimental)" hint={<>
      <p>Connect to an existing Fast Note Sync server. Preview Markdown notes and import missing pages individually or one inspected page at a time. No automatic sync, upload, overwrite or delete yet. Save the connection for this graph. macOS uses Keychain for the token; other platforms remember only the server and Vault.</p>
      <p>In Fast Note Sync, create a dedicated API token: protocol REST, client TineFastSync, note read (note_r), and access to the selected Vault. Do not reuse a client-bound Obsidian token.</p>
      <div style={{ display: "grid", gap: "8px", "max-width": "100%" }}>
        <label>HTTPS server <input class="settings-input" style={{ width: "100%" }} value={server()} disabled={busy() || loadingConfig()} placeholder="https://nas.example" onInput={e => { setServer(e.currentTarget.value); setToken(""); reset(); }} /></label>
        <label>Vault <input class="settings-input" style={{ width: "100%" }} value={vault()} disabled={busy() || loadingConfig()} onInput={e => { setVault(e.currentTarget.value); setToken(""); reset(); }} /></label>
        <label>REST-enabled token <input class="settings-input" style={{ width: "100%" }} type="password" autocomplete="off" value={token()} disabled={busy() || loadingConfig()} onInput={e => { setToken(e.currentTarget.value); reset(); }} /></label>
        <Show when={loadingConfig()}><p role="status">Loading saved configuration…</p></Show>
        <Show when={backend().fastSyncSaveConfig}>
          <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
            <button class="settings-btn" disabled={!ready()} onClick={saveConfig}>Save configuration</button>
            <button class="settings-btn" disabled={busy() || loadingConfig()} onClick={forgetConfig}>Forget saved configuration</button>
          </div>
        </Show>
        <button class="settings-btn" disabled={!ready()} onClick={() => load(1)}>{busy() ? "Working…" : "Connect and list notes"}</button>
        <Show when={list()}>{data => <>
          <div>Server notes: {data().total}; page {data().page}/{data().pages}. Unsafe or unsupported paths are omitted.</div>
          <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
            <button class="settings-btn" disabled={!ready() || data().page <= 1} onClick={() => load(data().page - 1)}>Previous</button>
            <button class="settings-btn" disabled={!ready() || data().page >= data().pages} onClick={() => load(data().page + 1)}>Next</button>
          </div>
          <button class="settings-btn" disabled={!ready() || data().notes.length === 0} onClick={() => void scanPage()}>Scan this page (read-only)</button>
          <div style={{ "max-height": "280px", overflow: "auto" }}>
            <For each={data().notes}>{note => <div style={{ display: "flex", gap: "8px", "align-items": "center", "justify-content": "space-between", padding: "4px 0" }}>
              <span style={{ "overflow-wrap": "anywhere", "min-width": "0" }}>{note.path}</span>
              <button class="settings-btn" disabled={!ready()} onClick={() => inspect(note.path)}>Inspect</button>
            </div>}</For>
          </div>
        </>}</Show>
        <Show when={batchProgress()}><p role="status">{batchProgress()}</p></Show>
        <Show when={batchRunning()}><button class="settings-btn" onClick={() => { stopBatch = true; }}>Stop after current request</button></Show>
        <Show when={batch()}>{results => <div>
          <p>Scan complete: {results().filter(n => n.outcome === "remote-only").length} missing, {results().filter(n => n.outcome === "identical").length} identical, {results().filter(n => n.outcome === "conflict").length} conflicts.</p>
          <div style={{ "max-height": "180px", overflow: "auto" }}>
            <For each={results()}>{note => <div>{note.path} — {note.outcome}</div>}</For>
          </div>
          <button class="settings-btn" disabled={!ready() || !results().some(n => n.outcome === "remote-only")} onClick={() => void importBatch()}>Import missing notes on this page</button>
        </div>}</Show>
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
