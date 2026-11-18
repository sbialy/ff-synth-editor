// Named end values of a module parameter (tracker-ff plug_abi.h PLUG_PARAM_NAME_MIN / PLUG_PARAM_NAME_MAX, the manifest's min_name and max_name):
// the page shows "Auto" at the bottom step of Glue's Makeup, as the device does, and a typed name sets that end. Pure functions, no Chrome.
import { describe, expect, test } from "bun:test"
import { endName, namedValue, paramValueText } from "../public/inserts.js"

const makeup = { name: "Makeup", unit: "dB", min: -0.5, max: 24, def: -0.5, step: 0.5, min_name: "Auto" }
const plain = { name: "Mix", unit: "%", min: 0, max: 100, def: 100, step: 1 }
const both = { name: "Width", unit: "", min: 0, max: 10, def: 5, step: 1, min_name: "Off", max_name: "Max" }
const mode = { name: "Mode", unit: "", min: 0, max: 1, def: 0, step: 1, enum: ["A", "B"], min_name: "never" }

describe("end names of a module parameter", () => {
  test("the bottom step of Makeup reads Auto, every other value a number with its unit", () => {
    expect(paramValueText(makeup, -0.5)).toBe("Auto")
    expect(paramValueText(makeup, 0)).toBe("0 dB")
    expect(paramValueText(makeup, 0.5)).toBe("0.5 dB")
    expect(paramValueText(makeup, 24)).toBe("24 dB")
  })
  test("a parameter without a name, and a module from before the names, read as they always did", () => {
    expect(paramValueText(plain, 0)).toBe("0 %")
    expect(paramValueText(plain, 100)).toBe("100 %")
    expect(endName(plain, 0)).toBeNull()
  })
  test("both ends, and an enum never takes a name", () => {
    expect(paramValueText(both, 0)).toBe("Off")
    expect(paramValueText(both, 5)).toBe("5")
    expect(paramValueText(both, 10)).toBe("Max")
    expect(endName(mode, 0)).toBeNull()
  })
  test("a typed name sets that end, in any case, and anything else is left to the number parser", () => {
    expect(namedValue(makeup, "Auto")).toBe(-0.5)
    expect(namedValue(makeup, " auto ")).toBe(-0.5)
    expect(namedValue(makeup, "6")).toBeNull()
    expect(namedValue(makeup, "")).toBeNull()
    expect(namedValue(both, "max")).toBe(10)
    expect(namedValue(plain, "auto")).toBeNull()
    expect(namedValue(mode, "never")).toBeNull()
  })
})
