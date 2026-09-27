import React from "react";
import Header from "../shared/Header";
import { cn } from "@/lib/utils";

interface IProps {
  children: React.ReactNode[] | React.ReactNode;
  className?: string;
  title?: string;
}
export default function PageLayout({ children, className, title }: IProps) {
  const header = Array.isArray(children)
    ? children.find(
        (child) => React.isValidElement(child) && child.type === Header
      )
    : null;

  const childrenWithoutHeader = Array.isArray(children)
    ? children.filter((child) => {
        return React.isValidElement(child) && child.type !== Header;
      })
    : children;

  return (
    <div className="flex flex-col w-full h-full">
      {header}
      <main
        className={cn(
          "flex flex-1 flex-col gap-4 overflow-y-auto mx-auto w-full",
          // The column has no definite height — it is sized by this element —
          // so max-h is load-bearing and flex-1 cannot do the job on its own
          // (min-h-0 here lets main grow to its full content height instead).
          // The reservation therefore has to match the chrome exactly: 48px of
          // header plus the 56px bottom margin below. The old 60px was short by
          // 44px, which is precisely the phantom second scrollbar that appeared
          // on every page whose content was taller than the window.
          header ? "mb-14 max-h-[calc(100vh-104px)]" : "max-h-[calc(100vh-60px)]",
          className
        )}
      >
        {childrenWithoutHeader}
      </main>
    </div>
  );
}
