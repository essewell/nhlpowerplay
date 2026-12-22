import type { ReactNode } from "react";
import { SiteHeader } from "../SiteHeader.tsx";

/** Static page: the title on the near boards, then one readable column. */
export function PageShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="flex w-full flex-col">
        <div className="boards relative">
          <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:py-9">
            <h1 className="type-wide m-0 text-[clamp(34px,8vw,64px)]">{title}</h1>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 sm:px-6 lg:pt-12">
          <div className="flex max-w-[66ch] flex-col gap-9">{children}</div>
        </div>
      </main>
    </>
  );
}

/** Heading plus its text. */
export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="flex flex-col gap-2.5">
      <h2 className="type-wide m-0 text-[22px] leading-[1.12] lg:text-[26px]">{title}</h2>
      {children}
    </section>
  );
}

export function Prose({ children }: { children: ReactNode }) {
  return <p className="m-0 text-[17px] leading-[1.55]">{children}</p>;
}
