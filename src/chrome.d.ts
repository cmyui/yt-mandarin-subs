// Minimal ambient types for the Chrome extension APIs we use (avoids pulling in
// the full @types/chrome dependency).
declare const chrome: {
  runtime: {
    getURL(path: string): string;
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
};
