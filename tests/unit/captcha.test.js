import { afterEach, describe, expect, it } from "vitest";
import { Captcha } from "../../src/sync/captcha.js";
import { Cloud } from "../../src/sync/cloud.js";

afterEach(() => {
  delete window.NUMO_CONFIG;
});

describe("verificación anti-robots (Turnstile)", () => {
  it("sin site key no hay verificación ni se manda nada de más", async () => {
    window.NUMO_CONFIG = {};
    expect(Captcha.enabled).toBe(false);
    const check = Captcha.mount(document.createElement("div"), "login");
    expect(check.active).toBe(false);
    expect(await check.token()).toBe("");
    expect(Cloud.captchaBody("")).toEqual({});
  });
  it("acepta solo una site key con forma válida", () => {
    window.NUMO_CONFIG = { turnstileSiteKey: "0x4AAAAAAGt1lRhZ1sn3lrl1" };
    expect(Captcha.enabled).toBe(true);
    window.NUMO_CONFIG = { turnstileSiteKey: "<script>" };
    expect(Captcha.enabled).toBe(false);
  });
  it("el token va donde lo espera Supabase", () => {
    expect(Cloud.captchaBody("tok")).toEqual({ gotrue_meta_security: { captcha_token: "tok" } });
  });
  it("un rechazo por captcha se explica en castellano", () => {
    expect(Cloud.authMessage({ code: "rejected", reason: "captcha_failed" })).toContain("no sos un robot");
  });
});
