// Объекты, доступные только внутри функций, которые исполняет Obsidian.
type State = {
  theme: string;
  zoom: { value: number };
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
};
type View = {
  file: { path: string };
  setTheme(theme: string): void;
  excalidrawData: { disableCompression: boolean };
  isSaveInProgress(): boolean;
  semaphores: { dirty: boolean; isEditingText: boolean };
  save(
    force: boolean,
    preventReload: boolean,
    override: boolean,
  ): Promise<void>;
  setDirty(): void;
  forceSave(): Promise<void>;
  excalidrawAPI: { getAppState(): State; updateScene(data: object): void };
};

export type Drawing = {
  id: string;
  type: string;
  link: string;
  frameId: string | null;
  groupIds: string[];
  containerId?: string;
  points: number[][];
  elbowed?: boolean;
  angle: number;
  startBinding?: unknown;
  endBinding?: unknown;
  boundElements?: unknown[];
  locked: boolean;
  width: number;
  height: number;
  roundness: { type: number } | null;
};

interface Automation {
  constructor: new (plugin: unknown, view: unknown) => Automation;
  plugin: unknown;
  executeCLI(
    args: object,
  ): Promise<{ ok: boolean; data: { revision: string; viewId?: string } }>;
  addEmbeddable(
    x: number,
    y: number,
    width: number,
    height: number,
    url: undefined,
    file: object,
  ): string;
  getViewElements(): Drawing[];
  copyViewElementsToEAforEditing(items: Drawing[]): void;
  getElement(id: string): Drawing;
  addElementsToView(
    move: boolean,
    save: boolean,
    top: boolean,
    restore: boolean,
  ): Promise<boolean>;
  getSceneFromFile(file: object): Promise<{ appState: State }>;
  destroy(): void;
}

declare global {
  const ExcalidrawAutomate: Automation;
  const app: {
    metadataCache: {
      getFileCache(file: object): {
        headings?: { heading: string }[];
        blocks?: Record<string, unknown>;
      } | null;
    };
    vault: { getFileByPath(path: string): object | null };
    workspace: {
      activeLeaf: { id: string; view: View };
      revealLeaf(leaf: object): Promise<void>;
      setActiveLeaf(leaf: object, options: object): void;
      getLeavesOfType(type: string): { id: string; view: View }[];
    };
  };
}
