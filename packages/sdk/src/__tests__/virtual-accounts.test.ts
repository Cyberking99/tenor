import { describe, expect, it } from "vitest";
import {
  createVirtualAccount,
  decodeVirtualAccount,
  encodeVirtualAccount,
  isVirtualAccount,
} from "../virtual-accounts.js";

const SAMPLE_CONTRACT = "CABUX7OYUQBYX6H3UZ6CN5VWSL2OUJCLES5IIEMWGJKFZKFRKKS74474";

describe("Protocol 30 Bell muxed W virtual accounts (CAP-0084)", () => {
  it("encodes and decodes W... addresses losslessly", () => {
    for (const id of [0n, 1n, 42n, 9_999_999n, 0xffff_ffff_ffff_ffffn]) {
      const w = encodeVirtualAccount(SAMPLE_CONTRACT, id);
      expect(w.startsWith("W")).toBe(true);
      expect(isVirtualAccount(w)).toBe(true);
      const decoded = decodeVirtualAccount(w);
      expect(decoded.smartAccountId).toBe(SAMPLE_CONTRACT);
      expect(decoded.labelId).toBe(id);
    }
  });

  it("produces distinct addresses for distinct neobank pockets", () => {
    const salary = createVirtualAccount(SAMPLE_CONTRACT, 1n, "Salary");
    const invoices = createVirtualAccount(SAMPLE_CONTRACT, 2n, "Client Invoices");
    expect(salary.address).not.toBe(invoices.address);
    expect(salary.baseContractId).toBe(SAMPLE_CONTRACT);
  });

  it("rejects invalid contract IDs and non-W addresses", () => {
    expect(() => encodeVirtualAccount("NOT_A_CONTRACT", 1n)).toThrow();
    expect(() => encodeVirtualAccount(SAMPLE_CONTRACT, -1n)).toThrow();
    expect(isVirtualAccount(SAMPLE_CONTRACT)).toBe(false);
    expect(() => decodeVirtualAccount(SAMPLE_CONTRACT)).toThrow();
  });
});
