
import { getTranslations } from "next-intl/server";

import { Kartica } from "@/components/ui";
import { ulogaNaKolegiju } from "@/lib/auth/guard";

export default async function Izvoz({
  params,
}: PageProps<"/[locale]/nastava/[kolegijId]/izvoz">) {
  const { kolegijId, locale } = await params;

  const [t, uloga] = await Promise.all([
    getTranslations("export"),
    ulogaNaKolegiju(kolegijId),
  ]);

  const summaryUrl =
    `/api/izvoz/${kolegijId}?vrsta=sazetak&locale=${locale}`;

  const attendanceUrl =
    `/api/izvoz/${kolegijId}?vrsta=dolaznost&locale=${locale}`;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">
          {t("page.title")}
        </h2>

        <p className="text-sm text-tekst-slab">
          {t("page.description")}
        </p>
      </div>

      {uloga === "asistent" && (
        <p className="rounded-lg border border-rub px-4 py-3 text-sm text-tekst-slab">
          {t("page.assistantNote")}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Kartica naslov={t("page.summaryTitle")}>
          <div className="space-y-4">
            <p className="text-sm text-tekst-slab">
              {t("page.summaryDescription")}
            </p>

            <a
              href={summaryUrl}
              className="inline-flex items-center justify-center rounded-lg border border-naglasak bg-naglasak/10 px-4 py-2 text-sm font-medium text-tekst hover:bg-naglasak/20"
            >
              {t("page.summaryDownload")}
            </a>
          </div>
        </Kartica>

        <Kartica naslov={t("page.attendanceTitle")}>
          <div className="space-y-4">
            <p className="text-sm text-tekst-slab">
              {t("page.attendanceDescription")}
            </p>

            <a
              href={attendanceUrl}
              className="inline-flex items-center justify-center rounded-lg border border-naglasak bg-naglasak/10 px-4 py-2 text-sm font-medium text-tekst hover:bg-naglasak/20"
            >
              {t("page.attendanceDownload")}
            </a>
          </div>
        </Kartica>
      </div>
    </div>
  );
}