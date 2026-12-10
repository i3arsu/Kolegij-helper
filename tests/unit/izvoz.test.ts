
import { describe, expect, it } from "vitest";
import { uCsv } from "@/lib/izvoz/csv";

describe("uCsv", () => {
  it("dodaje UTF-8 BOM na početak datoteke", () => {
    const rezultat = uCsv(
      [["JMBAG", "Ime"], ["0012345678", "Ivan"]],
      "hr",
    );

    expect(rezultat.startsWith("\uFEFF")).toBe(true);
  });

  it("koristi separator ; i decimalni zarez za hrvatski jezik", () => {
    const rezultat = uCsv(
      [["Ime", "Bodovi"], ["Ivan", 1234.5]],
      "hr",
    );

    expect(rezultat).toBe(
      "\uFEFFIme;Bodovi\r\nIvan;1234,5",
    );
  });

  it("koristi separator , i decimalnu točku za engleski jezik", () => {
    const rezultat = uCsv(
      [["Name", "Points"], ["Ivan", 1234.5]],
      "en",
    );

    expect(rezultat).toBe(
      "\uFEFFName,Points\r\nIvan,1234.5",
    );
  });

  it("koristi CRLF za odvajanje redaka", () => {
    const rezultat = uCsv(
      [["Ime"], ["Ivan"], ["Klara"]],
      "hr",
    );

    expect(rezultat).toBe(
      "\uFEFFIme\r\nIvan\r\nKlara",
    );
  });

  it.each([
    {
      vrijednost: "tekst;separator",
      ocekivano: '"tekst;separator"',
    },
    {
      vrijednost: 'tekst "navodnici"',
      ocekivano: '"tekst ""navodnici"""',
    },
    {
      vrijednost: "prvi\nredak",
      ocekivano: '"prvi\nredak"',
    },
    {
      vrijednost: "prvi\rredak",
      ocekivano: '"prvi\rredak"',
    },
  ])(
    "escapira ćeliju koja sadrži separator, navodnike ili novi red",
    ({ vrijednost, ocekivano }) => {
      const rezultat = uCsv(
        [["Ime"], [vrijednost]],
        "hr",
      );

      expect(rezultat).toBe(
        `\uFEFFIme\r\n${ocekivano}`,
      );
    },
  );

  it.each([
    ["=1+1", "'=1+1"],
    ["+SUM(1,2)", '"\'+SUM(1,2)"'],
    ["-123", "'-123"],
    ["@formula", "'@formula"],
    ["\t=1", "'\t=1"],
    ["\r=1", '"\'\r=1"'],
  ])(
    "štiti vrijednosti koje počinju opasnim znakom",
    (vrijednost, ocekivano) => {
      const rezultat = uCsv(
        [["Vrijednost"], [vrijednost]],
        "en",
      );

      expect(rezultat).toBe(
        `\uFEFFVrijednost\r\n${ocekivano}`,
      );
    },
  );

  it("čuva hrvatske dijakritičke znakove", () => {
    const rezultat = uCsv(
      [["Prezime"], ["Šarić"], ["Čović"], ["Đurić"]],
      "hr",
    );

    expect(rezultat).toContain("Šarić");
    expect(rezultat).toContain("Čović");
    expect(rezultat).toContain("Đurić");
  });

  it("pretvara null u praznu ćeliju", () => {
    const rezultat = uCsv(
      [["Ime", "Bodovi"], ["Ivan", null]],
      "hr",
    );

    expect(rezultat).toBe(
      "\uFEFFIme;Bodovi\r\nIvan;",
    );
  });

  it("ne grupira tisućice kod velikih brojeva", () => {
    const rezultat = uCsv(
      [["Bodovi"], [1234567.89]],
      "hr",
    );

    expect(rezultat).toBe(
      "\uFEFFBodovi\r\n1234567,89",
    );

    expect(rezultat).not.toContain("1.234.567");
  });

  it("štiti negativne numeričke vrijednosti od formula injection napada", () => {
    const rezultat = uCsv(
        [["Bodovi"], [-12.5]],
        "en",
    );

    expect(rezultat).toBe(
        "\uFEFFBodovi\r\n'-12.5",
        );
    });
});
