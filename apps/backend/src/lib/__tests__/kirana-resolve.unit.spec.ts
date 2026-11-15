import { resolveItem, type Candidate } from "../kirana/resolve"

const item = (
  sku: string,
  title: string,
  price: number,
  available: number,
  salesShare: number,
  aliases: string[],
  group?: string,
  category?: string
): Candidate => ({ variant_id: `v_${sku}`, sku, title, unit: "", price, available, salesShare, group, category, aliases })

const catalog: Candidate[] = [
  item("AASH", "Aashirvaad atta 5 kg", 285, 0, 0.7, ["godhumai maavu", "Aashirvaad", "atta"], "atta", "Staples"),
  item("PILL", "Pillsbury Chakki atta 5 kg", 265, 20, 0.3, ["godhumai maavu", "Pillsbury", "atta"], "atta", "Staples"),
  item("GOLD", "Gold Winner sunflower oil 1 L", 180, 13, 0.43, ["sooriyagandhi ennai", "sunflower oil", "oil", "Gold Winner"], "sunflower-oil", "Oil"),
  item("SUND", "Sundrop sunflower oil 1 L", 195, 40, 0.29, ["sooriyagandhi ennai", "sunflower oil", "oil", "Sundrop"], "sunflower-oil", "Oil"),
  item("FREE", "Freedom sunflower oil 1 L", 170, 40, 0.28, ["sooriyagandhi ennai", "sunflower oil", "oil", "Freedom"], "sunflower-oil", "Oil"),
  item("COCO", "Coconut oil 500 ml", 150, 30, 0, ["thengai ennai", "coconut oil"], undefined, "Oil"),
  item("TEA", "Chakra Gold tea 250 g", 150, 20, 1, ["tea thool", "Chakra Gold", "tea"]),
]

describe("resolveItem (PRD cases)", () => {
  it("Aashirvaad out of stock -> out, Pillsbury substitute", () => {
    const r = resolveItem("Aashavadha atta", catalog)
    expect(r.resolution).toBe("out")
    expect(r.matches[0].sku).toBe("AASH")
    expect(r.substitute?.sku).toBe("PILL")
  })

  it("sunflower oil -> choice of 3 in share order", () => {
    for (const text of ["sunflower oil", "oil", "sooriyagandhi ennai"]) {
      const r = resolveItem(text, catalog)
      expect(r.resolution).toBe("choice")
      expect(r.matches.map((m) => m.price)).toEqual([180, 195, 170])
    }
  })

  it("Gold Winner named -> ok", () => {
    const r = resolveItem("Gold Winner", catalog)
    expect(r.resolution).toBe("ok")
    expect(r.matches[0].sku).toBe("GOLD")
  })

  it("unknown brand (Sunrise tea) -> offer Chakra Gold as a choice, never a direct add", () => {
    const r = resolveItem("Sunrise tea kudunga", catalog, undefined, ["kudunga"])
    expect(r.resolution).toBe("choice")
    expect(r.not_found).toEqual(["sunrise"])
    expect(r.matches[0].sku).toBe("TEA")
  })

  it("qty 25 -> confirm", () => {
    expect(resolveItem("Gold Winner", catalog, 25).confirm).toMatch(/Did you mean 25/)
  })
})
