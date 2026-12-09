
import type { NextRequest } from "next/server";

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  dohvatiProfil,
  ulogaNaKolegiju,
  upit,
  type Profil,
} from "@/lib/auth/guard";
import {
  izvozDolaznosti,
  izvozSazetka,
} from "@/lib/servisi/izvoz";

import { GET } from "@/app/api/izvoz/[kolegijId]/route";

// Prepare mocks before loading the route.
const {
  izvozSazetkaMock,
  izvozDolaznostiMock,
} = vi.hoisted(() => ({
  izvozSazetkaMock: vi.fn(),
  izvozDolaznostiMock: vi.fn(),
}));

vi.mock("@/lib/auth/guard", () => ({
  dohvatiProfil: vi.fn(),
  ulogaNaKolegiju: vi.fn(),
  upit: vi.fn(),
}));

vi.mock("@/lib/servisi/izvoz", () => ({
  izvozSazetka: izvozSazetkaMock,
  izvozDolaznosti: izvozDolaznostiMock,
}));

const KOLEGIJ_ID = "33333333-3333-4333-8333-333333333333";

const STUDENT_ID = "66666666-6666-4666-8666-666666666666";

const TERMIN_ID_1 = "77777777-7777-4777-8777-777777777777";
const TERMIN_ID_2 = "88888888-8888-4888-8888-888888888888";

const ZADATAK_ID = "55555555-5555-4555-8555-555555555555";

function profilNastavnika(
  izmjene: Partial<Profil> = {},
): Profil {
  return {
    korisnikId: "22222222-2222-4222-8222-222222222222",
    email: "nastavnik@example.test",
    jeAdmin: false,
    moraPromijenitiLozinku: false,
    osoblje: {
      id: "44444444-4444-4444-8444-444444444444",
      ime: "Pero",
      prezime: "Perić",
      titula: null,
    },
    student: null,
    ...izmjene,
  };
}

function napraviZahtjev(
  opcije: {
    vrsta?: string | null;
    locale?: string;
    kolegijId?: string;
  } = {},
): NextRequest {
  const {
    vrsta = "sazetak",
    locale = "hr",
    kolegijId = KOLEGIJ_ID,
  } = opcije;

  const url = new URL(
    `https://example.test/api/izvoz/${kolegijId}`,
  );

  if (vrsta !== null) {
    url.searchParams.set("vrsta", vrsta);
  }

  url.searchParams.set("locale", locale);

  return {
    nextUrl: url,
  } as unknown as NextRequest;
}

async function pozoviGet(
  opcije: Parameters<typeof napraviZahtjev>[0] = {},
) {
  const request = napraviZahtjev(opcije);

  return GET(request, {
    params: Promise.resolve({
      kolegijId: opcije.kolegijId ?? KOLEGIJ_ID,
    }),
  });
}

/**
 * Reads CSV as bytes to verify the actual UTF-8 BOM.
 * Response.text() automatically removes the leading BOM.
 */
async function procitajCsv(
  response: Response,
): Promise<string> {
  const bajtovi = new Uint8Array(
    await response.arrayBuffer(),
  );

  // UTF-8 BOM: EF BB BF.
  expect(Array.from(bajtovi.slice(0, 3))).toEqual([
    0xef,
    0xbb,
    0xbf,
  ]);

  return new TextDecoder("utf-8").decode(
    bajtovi.slice(3),
  );
}

/**
 * Simulates the Kysely query used to retrieve the course
 * code and current date.
 *
 * The export service results are provided by separate mocks.
 */
function postaviUspjesanUpit(
  kolegij: {
    sifra: string;
    datum: string;
  } | null = {
    sifra: "PRG2",
    datum: "2026-12-08",
  },
) {
  const executeTakeFirst = vi
    .fn()
    .mockResolvedValue(kolegij);

  const tx = {
    selectFrom: vi.fn(() => ({
      select: vi.fn(() => ({
        where: vi.fn(() => ({
          executeTakeFirst,
        })),
      })),
    })),
  };

  vi.mocked(upit).mockImplementation(
    (async (
      fn: (
        tx: never,
        profil: Profil,
      ) => Promise<unknown>,
    ) => fn(
      tx as never,
      profilNastavnika(),
    )) as typeof upit,
  );

  return {
    tx,
    executeTakeFirst,
  };
}

describe("GET /api/izvoz/[kolegijId]", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(dohvatiProfil).mockResolvedValue(
      profilNastavnika(),
    );

    vi.mocked(ulogaNaKolegiju).mockResolvedValue(
      "nastavnik",
    );

    vi.mocked(izvozSazetka).mockResolvedValue({
      zadaci: [],
      studenti: [],
    });

    vi.mocked(izvozDolaznosti).mockResolvedValue({
      termini: [],
      studenti: [],
    });
  });

  // --------------------------------------------------
  // Authentication and validation
  // --------------------------------------------------

  it("vraća 404 kada ID kolegija nije valjan UUID", async () => {
    const response = await pozoviGet({
      kolegijId: "nije-uuid",
    });

    expect(response.status).toBe(404);

    expect(dohvatiProfil).not.toHaveBeenCalled();
    expect(ulogaNaKolegiju).not.toHaveBeenCalled();
    expect(upit).not.toHaveBeenCalled();
  });

  it("vraća 401 kada korisnik nije prijavljen", async () => {
    vi.mocked(dohvatiProfil).mockResolvedValue(null);

    const response = await pozoviGet();

    expect(response.status).toBe(401);

    await expect(response.json()).resolves.toEqual({
      greska: "Prijavite se za preuzimanje datoteke.",
    });

    expect(ulogaNaKolegiju).not.toHaveBeenCalled();
    expect(upit).not.toHaveBeenCalled();
  });

  it("vraća 403 kada korisnik mora promijeniti lozinku", async () => {
    vi.mocked(dohvatiProfil).mockResolvedValue(
      profilNastavnika({
        moraPromijenitiLozinku: true,
      }),
    );

    const response = await pozoviGet();

    expect(response.status).toBe(403);

    await expect(response.json()).resolves.toEqual({
      greska: "Prije nastavka morate promijeniti lozinku.",
    });

    expect(ulogaNaKolegiju).not.toHaveBeenCalled();
    expect(upit).not.toHaveBeenCalled();
  });

  it("vraća 500 kada provjera sesije izazove grešku", async () => {
    vi.mocked(dohvatiProfil).mockRejectedValue(
      new Error("Greška sesije"),
    );

    const response = await pozoviGet();

    expect(response.status).toBe(500);

    await expect(response.json()).resolves.toEqual({
      greska: "Nije moguće provjeriti sesiju.",
    });

    expect(ulogaNaKolegiju).not.toHaveBeenCalled();
  });

  it("vraća 400 kada vrsta izvoza nije podržana", async () => {
    const response = await pozoviGet({
      vrsta: "nepoznato",
    });

    expect(response.status).toBe(400);

    await expect(response.json()).resolves.toEqual({
      greska: "Nepoznata vrsta izvoza.",
    });

    expect(ulogaNaKolegiju).not.toHaveBeenCalled();
    expect(upit).not.toHaveBeenCalled();
  });

  it.each([null, "student"] as const)(
    "vraća 404 kada korisnik nema dopuštenu ulogu: %s",
    async (uloga) => {
      vi.mocked(ulogaNaKolegiju).mockResolvedValue(
        uloga,
      );

      const response = await pozoviGet();

      expect(response.status).toBe(404);

      expect(ulogaNaKolegiju).toHaveBeenCalledWith(
        KOLEGIJ_ID,
      );

      expect(upit).not.toHaveBeenCalled();
    },
  );

  it("dopušta asistentu izvoz kroz njegov analitički opseg", async () => {
    vi.mocked(ulogaNaKolegiju).mockResolvedValue(
      "asistent",
    );

    const { tx } = postaviUspjesanUpit();

    const response = await pozoviGet();

    expect(response.status).toBe(200);

    expect(izvozSazetka).toHaveBeenCalledWith(
      tx,
      KOLEGIJ_ID,
    );
  });

  // --------------------------------------------------
  // Course summary export
  // --------------------------------------------------

  it("vraća hrvatski CSV sa sažetkom i ispravnim zaglavljima", async () => {
    postaviUspjesanUpit();

    vi.mocked(izvozSazetka).mockResolvedValue({
      zadaci: [
        {
          id: ZADATAK_ID,
          naslov: "Zadatak",
        },
      ],
      studenti: [
        {
          student_id: STUDENT_ID,
          jmbag: "0012345678",
          prezime: "Perić",
          ime: "Ana",
          grupa_predavanje: "P1",
          grupa_vjezbe: "V1",
          dolaznost_p: 80,
          dolaznost_v: 75,
          bodovi_po_zadatku: {
            [ZADATAK_ID]: 7,
          },
          ukupno_bodova: 7,
          zadovoljava: true,
        },
      ],
    });

    const response = await pozoviGet({
      vrsta: "sazetak",
      locale: "hr",
    });

    expect(response.status).toBe(200);

    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );

    expect(
      response.headers.get("content-disposition"),
    ).toContain(
      "filename*=UTF-8''PRG2-sazetak-2026-12-08.csv",
    );

    expect(
      response.headers.get("x-content-type-options"),
    ).toBe("nosniff");

    expect(
      response.headers.get("cache-control"),
    ).toBe("private, no-store");

    const csv = await procitajCsv(response);

    expect(csv).toContain(
      "JMBAG;Prezime;Ime;Grupa predavanja;Grupa vježbi",
    );

    // Excel must preserve the leading zero of JMBAG.
    expect(csv).toContain(
      '="0012345678";Perić;Ana;P1;V1;80;75;7;7;Da',
    );

    expect(izvozSazetka).toHaveBeenCalledTimes(1);
    expect(izvozDolaznosti).not.toHaveBeenCalled();
  });

  it("čuva vodeću nulu JMBAG-a i štiti ime od CSV formula injectiona", async () => {
    postaviUspjesanUpit();

    vi.mocked(izvozSazetka).mockResolvedValue({
      zadaci: [],
      studenti: [
        {
          student_id: STUDENT_ID,
          jmbag: "0303012345",
          prezime: "Perić",
          ime: "=Ana",
          grupa_predavanje: "P1",
          grupa_vjezbe: "V1",
          dolaznost_p: 80,
          dolaznost_v: 75,
          bodovi_po_zadatku: {},
          ukupno_bodova: 0,
          zadovoljava: true,
        },
      ],
    });

    const response = await pozoviGet({
      vrsta: "sazetak",
      locale: "hr",
    });

    expect(response.status).toBe(200);

    const csv = await procitajCsv(response);

    // Excel preserves the leading zero.
    expect(csv).toContain('="0303012345"');

    // The normal injection guard still protects other cells.
    expect(csv).toContain(";Perić;'=Ana;");

    // The internal placeholder must never appear in the output.
    expect(csv).not.toContain("__JMBAG_");
  });

  it("ne pretvara nevaljani JMBAG u Excel formulu", async () => {
    postaviUspjesanUpit();

    vi.mocked(izvozSazetka).mockResolvedValue({
      zadaci: [],
      studenti: [
        {
          student_id: STUDENT_ID,
          jmbag: "12345",
          prezime: "Perić",
          ime: "Ana",
          grupa_predavanje: "P1",
          grupa_vjezbe: "V1",
          dolaznost_p: 80,
          dolaznost_v: 75,
          bodovi_po_zadatku: {},
          ukupno_bodova: 0,
          zadovoljava: true,
        },
      ],
    });

    const response = await pozoviGet({
      vrsta: "sazetak",
      locale: "hr",
    });

    expect(response.status).toBe(200);

    const csv = await procitajCsv(response);

    expect(csv).toContain(
      "12345;Perić;Ana;P1;V1;80;75;0;Da",
    );

    expect(csv).not.toContain('="12345"');
  });

  // --------------------------------------------------
  // Attendance matrix export
  // --------------------------------------------------

  it("vraća englesku matricu dolaznosti sa statusima A i E", async () => {
    postaviUspjesanUpit();

    vi.mocked(izvozDolaznosti).mockResolvedValue({
      termini: [
        {
          id: TERMIN_ID_1,
          pocetak: new Date("2026-12-08T12:00:00.000Z"),
          grupa: "V1",
        },
      ],
      studenti: [
        {
          student_id: STUDENT_ID,
          jmbag: "0012345678",
          prezime: "Perić",
          ime: "Ana",
          dolaznosti: {
            [TERMIN_ID_1]: "odsutan",
          },
        },
      ],
    });

    const response = await pozoviGet({
      vrsta: "dolaznost",
      locale: "en",
    });

    expect(response.status).toBe(200);

    const csv = await procitajCsv(response);

    expect(csv).toContain(
      "JMBAG,Surname,First name,8 Dec 2026 13:00 - V1",
    );

    expect(csv).toContain(
      '="0012345678",Perić,Ana,A',
    );

    expect(izvozDolaznosti).toHaveBeenCalledTimes(1);
    expect(izvozSazetka).not.toHaveBeenCalled();
  });

  it("razlikuje termine iste grupe istog dana pomoću zagrebačkog vremena", async () => {
    postaviUspjesanUpit();

    vi.mocked(izvozDolaznosti).mockResolvedValue({
      termini: [
        {
          id: TERMIN_ID_1,
          pocetak: new Date("2026-12-08T09:00:00.000Z"),
          grupa: "V1",
        },
        {
          id: TERMIN_ID_2,
          pocetak: new Date("2026-12-08T11:00:00.000Z"),
          grupa: "V1",
        },
      ],
      studenti: [],
    });

    const response = await pozoviGet({
      vrsta: "dolaznost",
      locale: "en",
    });

    expect(response.status).toBe(200);

    const csv = await procitajCsv(response);

    expect(csv).toContain(
      "JMBAG,Surname,First name,8 Dec 2026 10:00 - V1,8 Dec 2026 12:00 - V1",
    );
  });

  // --------------------------------------------------
  // Database and export errors
  // --------------------------------------------------

  it("vraća 404 kada kolegij nije pronađen", async () => {
    const { executeTakeFirst } = postaviUspjesanUpit(
      null,
    );

    const response = await pozoviGet();

    expect(response.status).toBe(404);

    expect(executeTakeFirst).toHaveBeenCalledTimes(1);

    expect(izvozSazetka).not.toHaveBeenCalled();
    expect(izvozDolaznosti).not.toHaveBeenCalled();
  });

  it("vraća 500 kada izvoz izazove grešku", async () => {
    postaviUspjesanUpit();

    vi.mocked(izvozSazetka).mockRejectedValue(
      new Error("Greška testne baze"),
    );

    const response = await pozoviGet();

    expect(response.status).toBe(500);

    await expect(response.json()).resolves.toEqual({
      greska: "Nije moguće izvesti podatke.",
    });
  });
});