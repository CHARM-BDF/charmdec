import { useState, useEffect } from "react";
import { X } from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import type { ProviderName } from "../types.ts";

const PROVIDERS: Array<{ id: ProviderName; label: string }> = [
  { id: "vertex", label: "Google Vertex AI (ADC)" },
  { id: "anthropic", label: "Anthropic" },
  { id: "bedrock", label: "AWS Bedrock" },
  { id: "openai", label: "OpenAI" },
  { id: "gemini", label: "Google Gemini (API Key)" },
  { id: "ollama", label: "Ollama (Local)" },
];

export default function SettingsModal() {
  const open = useWorkspaceStore(s => s.settingsOpen);
  const setOpen = useWorkspaceStore(s => s.setSettingsOpen);
  const settings = useWorkspaceStore(s => s.settings);
  const models = useWorkspaceStore(s => s.models);
  const saveSettings = useWorkspaceStore(s => s.saveSettings);

  const [provider, setProvider] = useState<ProviderName>("vertex");
  const [model, setModel] = useState("gemini-4-neon");
  const [theme, setTheme] = useState<"light" | "dark" | "system">("system");
  const [apiKey, setApiKey] = useState("");
  const [gcpProject, setGcpProject] = useState("");
  const [gcpLocation, setGcpLocation] = useState("global");
  const [eigeniusMcpUrl, setEigeniusMcpUrl] = useState("");
  const [eigeniusMcpToken, setEigeniusMcpToken] = useState("");

  useEffect(() => {
    if (settings) {
      setProvider(settings.provider);
      setModel(settings.model);
      setTheme(settings.theme);
      setApiKey(settings.apiKeys?.[settings.provider] || "");
      setGcpProject(
        settings.googleCloudProject || settings.envStatus?.googleCloudProject || ""
      );
      setGcpLocation(
        settings.googleCloudLocation ||
          settings.envStatus?.googleCloudLocation ||
          "global"
      );
      setEigeniusMcpUrl(
        settings.eigeniusMcpUrl || settings.envStatus?.eigeniusMcpUrl || ""
      );
      setEigeniusMcpToken(settings.eigeniusMcpToken || "");
    }
  }, [settings, open]);

  if (!open) return null;

  const providerModels = models[provider] || [];

  const handleSave = async () => {
    const nextKeys = { ...(settings?.apiKeys || {}) };
    if (apiKey.trim()) {
      nextKeys[provider] = apiKey.trim();
    }
    await saveSettings({
      provider,
      model,
      theme,
      apiKeys: nextKeys,
      googleCloudProject: gcpProject.trim() || undefined,
      googleCloudLocation: gcpLocation.trim() || "global",
      eigeniusMcpUrl: eigeniusMcpUrl.trim() || undefined,
      eigeniusMcpToken: eigeniusMcpToken.trim() || undefined,
    });
    setOpen(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl w-full max-w-md p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">CharmDec Settings</h2>
          <button
            onClick={() => setOpen(false)}
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-zinc-500 mb-1">Provider</label>
            <select
              value={provider}
              onChange={e => {
                const next = e.target.value as ProviderName;
                setProvider(next);
                setModel((models[next] || [])[0] || "");
                setApiKey(settings?.apiKeys?.[next] || "");
              }}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5"
            >
              {PROVIDERS.map(p => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-zinc-500 mb-1">Model</label>
            <select
              value={providerModels.includes(model) ? model : "__custom__"}
              onChange={e => {
                if (e.target.value !== "__custom__") setModel(e.target.value);
              }}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono mb-1.5"
            >
              {providerModels.map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              {!providerModels.includes(model) && (
                <option value="__custom__">Custom: {model}</option>
              )}
            </select>
            <input
              value={model}
              onChange={e => setModel(e.target.value)}
              placeholder="Or type any model ID"
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1 font-mono text-[11px]"
            />
          </div>

          {provider === "vertex" && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 p-2.5 space-y-2">
              <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                Uses Google Cloud ADC (no API key needed — run{" "}
                <code className="font-mono">gcloud auth application-default login</code>).
              </div>
              <div>
                <label className="block font-medium text-zinc-500 mb-1">
                  GOOGLE_CLOUD_PROJECT
                </label>
                <input
                  value={gcpProject}
                  onChange={e => setGcpProject(e.target.value)}
                  placeholder="your-gcp-project"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-zinc-500 mb-1">
                  GOOGLE_CLOUD_LOCATION
                </label>
                <input
                  value={gcpLocation}
                  onChange={e => setGcpLocation(e.target.value)}
                  placeholder="global"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono"
                />
              </div>
            </div>
          )}

          {(provider === "anthropic" || provider === "openai" || provider === "gemini") && (
            <div>
              <label className="block font-medium text-zinc-500 mb-1">
                API Key ({provider}) — leave blank to use server env
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                placeholder="Optional override"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono"
              />
            </div>
          )}

          <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 p-2.5 space-y-2">
            <div className="text-[11px] font-medium text-indigo-900 dark:text-indigo-200">
              Eigenius Kernel (Live Rule Stress Testing)
            </div>
            <div>
              <label className="block font-medium text-zinc-500 mb-1">
                Eigenius MCP URL (hosted or local)
              </label>
              <input
                value={eigeniusMcpUrl}
                onChange={e => setEigeniusMcpUrl(e.target.value)}
                placeholder="http://localhost:8080/mcp"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block font-medium text-zinc-500 mb-1">
                Bearer Token (optional)
              </label>
              <input
                type="password"
                value={eigeniusMcpToken}
                onChange={e => setEigeniusMcpToken(e.target.value)}
                placeholder={
                  settings?.envStatus?.hasEigeniusToken
                    ? "Using EIGENIUS_MCP_TOKEN from server env"
                    : "Optional"
                }
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px]"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-zinc-500 mb-1">Theme</label>
            <div className="flex gap-2">
              {(["light", "dark", "system"] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  className={`flex-1 py-1.5 rounded-lg border capitalize ${
                    theme === t
                      ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 font-medium"
                      : "border-zinc-200 dark:border-zinc-700 text-zinc-500"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            onClick={() => setOpen(false)}
            className="px-3 py-1.5 rounded-lg text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
