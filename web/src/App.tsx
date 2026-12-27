import { useEffect } from "react";
import Sidebar from "./components/Sidebar.tsx";
import WalkthroughPane from "./components/WalkthroughPane.tsx";
import ChatPane from "./components/ChatPane.tsx";
import WorkbenchPane from "./components/WorkbenchPane.tsx";
import InspectorDrawer from "./components/InspectorDrawer.tsx";
import SettingsModal from "./components/SettingsModal.tsx";
import { useWorkspaceStore } from "./stores/workspaceStore.ts";

export default function App() {
  const bootstrap = useWorkspaceStore(s => s.bootstrap);
  const disconnectLiveEvents = useWorkspaceStore(s => s.disconnectLiveEvents);
  const applyLocationHash = useWorkspaceStore(s => s.applyLocationHash);
  const theme = useWorkspaceStore(s => s.settings?.theme ?? "system");
  const sidebarOpen = useWorkspaceStore(s => s.sidebarOpen);
  const setSidebarOpen = useWorkspaceStore(s => s.setSidebarOpen);
  const walkthroughOpen = useWorkspaceStore(s => s.walkthroughOpen);
  const chatDrawerOpen = useWorkspaceStore(s => s.chatDrawerOpen);
  const inspectorOpen = useWorkspaceStore(s => s.inspectorTarget !== null);

  useEffect(() => {
    bootstrap();
    return () => {
      disconnectLiveEvents();
    };
  }, [bootstrap, disconnectLiveEvents]);

  useEffect(() => {
    const onHashChange = () => {
      void applyLocationHash();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [applyLocationHash]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen(!useWorkspaceStore.getState().sidebarOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setSidebarOpen]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else if (theme === "light") {
      root.classList.remove("dark");
    } else {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      root.classList.toggle("dark", prefersDark);
    }
  }, [theme]);

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {sidebarOpen && <Sidebar />}
      {walkthroughOpen && <WalkthroughPane />}
      <main className="flex-1 flex min-w-0 overflow-hidden">
        <WorkbenchPane />
        {inspectorOpen && <InspectorDrawer />}
        {chatDrawerOpen && <ChatPane />}
      </main>
      <SettingsModal />
    </div>
  );
}
