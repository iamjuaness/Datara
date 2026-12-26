import { useState } from "react";

const key = (projectId: string) => `datara.kaggle.${projectId}`;

/** The address of the competition or of the dataset. Each project remembers its last one. */
export function useAddress(projectId: string) {
  const [address, setAddress] = useState(() => localStorage.getItem(key(projectId)) ?? "");
  return {
    address,
    setAddress: (text: string) => {
      setAddress(text);
      localStorage.setItem(key(projectId), text.trim());
    },
  };
}

/** `true` for the address of a dataset, or for `owner/name`. The backend checks the complete address. */
export function isDataset(address: string): boolean {
  const text = address.trim();
  return /kaggle\.com\/datasets\//.test(text) || /^[\w-]+\/[\w-]+$/.test(text);
}
