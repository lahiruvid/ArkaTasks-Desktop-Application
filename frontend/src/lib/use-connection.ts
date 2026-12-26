import { useSyncExternalStore } from "react";
import {
  getConnection,
  onConnectionChange,
  type Connection,
} from "@/lib/connection";

export const useConnection = (): Connection =>
  useSyncExternalStore(onConnectionChange, getConnection, () => "online");

/** False: the plan is view only. */
export const useIsOnline = (): boolean => useConnection() === "online";
