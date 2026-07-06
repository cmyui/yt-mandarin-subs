// Minimal ambient types for the Chrome extension APIs we use (avoids pulling in
// the full @types/chrome dependency).
declare const chrome: {
  runtime: {
    id?: string;
    getURL(path: string): string;
    sendMessage(message: any): Promise<any>;
    onMessage: {
      addListener(
        cb: (message: any, sender: { tab?: { id?: number } }, sendResponse: (r?: any) => void) => void,
      ): void;
    };
    onInstalled: { addListener(cb: () => void): void };
    onStartup: { addListener(cb: () => void): void };
  };
  storage: {
    local: {
      get(keys: string[] | Record<string, unknown>): Promise<Record<string, any>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    onChanged: {
      addListener(
        cb: (
          changes: Record<string, { newValue?: any; oldValue?: any }>,
          areaName: string,
        ) => void,
      ): void;
    };
  };
  action: {
    setIcon(details: { tabId?: number; path?: Record<number, string> | string }): Promise<void>;
  };
  tabs: {
    query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<{ id?: number }[]>;
    sendMessage(tabId: number, message: any): Promise<any>;
  };
};
