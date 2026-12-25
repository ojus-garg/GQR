"use client";

import { btnCls } from "@/components/ui";

export function PrintButton() {
  return (
    <button className={`${btnCls} print:hidden`} type="button" onClick={() => window.print()}>
      Print standee
    </button>
  );
}
