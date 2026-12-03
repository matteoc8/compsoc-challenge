import type { Metadata } from "next";
import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Compiler",
  description: "Write and run Python, C++, Java, JavaScript, C, C#, Go, Rust, Kotlin and TypeScript in the browser",
};

export default function CompilerLayout({ children }: { children: React.ReactNode }) {
  return <SiteShell wide>{children}</SiteShell>;
}
