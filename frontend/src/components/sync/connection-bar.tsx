"use client";

import { useEffect, useRef, useState } from "react";
import { CloudOff, Wifi, WifiOff } from "lucide-react";
import type { Connection } from "@/lib/connection";
import { useConnection } from "@/lib/use-connection";
import { cn } from "@/lib/utils";

const BACK_FOR = 6_000;

const bars = {
  "no-internet": {
    icon: WifiOff,
    look: "border-amber-200 bg-amber-50 text-amber-950",
    title: "No internet.",
    text: "You see the saved plan. You can change it when the internet is back.",
  },
  "server-down": {
    icon: CloudOff,
    look: "border-amber-200 bg-amber-50 text-amber-950",
    title: "The server has a problem.",
    text: "You see the saved plan. You can change it when the server works again.",
  },
  back: {
    icon: Wifi,
    look: "border-emerald-300 bg-emerald-100 text-emerald-950",
    title: "Online again.",
    text: "You can change the plan now.",
  },
};

/** True for some seconds after the app was disconnected. */
function useIsBack(connection: Connection): boolean {
  const [isBack, setIsBack] = useState(false);
  const before = useRef(connection);
  useEffect(() => {
    const wasOnline = before.current === "online";
    before.current = connection;
    if (wasOnline || connection !== "online") return;
    setIsBack(true);
    const timer = window.setTimeout(() => setIsBack(false), BACK_FOR);
    return () => window.clearTimeout(timer);
  }, [connection]);
  return isBack;
}

/** Above every page: the plan is view only, or it can be changed again. */
export function ConnectionBar() {
  const connection = useConnection();
  const isBack = useIsBack(connection);
  const bar =
    connection !== "online" ? bars[connection] : isBack ? bars.back : null;
  return (
    <div role="status">
      {bar ? (
        <p
          className={cn(
            "flex items-start gap-2 border-b px-4 py-2 text-sm lg:px-8",
            bar.look
          )}
        >
          <bar.icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong className="font-semibold">{bar.title}</strong> {bar.text}
          </span>
        </p>
      ) : null}
    </div>
  );
}
