# Shared creatures added to Favorites

Creatures that someone shared as a Fluoddity link (`...#b=<payload>`) and
Jensen asked to keep. Each one is decoded with the app's own reader
(`decodeShareLink` in `src/config/shareLink.ts`, then `fromDocument` in
`src/config/persistence.ts`), saved as `configs/Favorites/<Name>.json`, and
shipped with `npm run sync:configs`. `src/evolve/favoritesInbox.ts` then adds it
once to every pool that already exists, so it shows under File > Load >
Favorites and the evolve pool can draw on it.

Naming: the share code puts `Shared-` in front of a name; the file drops it
(`Shared-Shimmy` is saved as `Shimmy`).

What a favorite cannot hold: the morph has no lighting system, so a link's
`light=` block (Signal, Sun, Bar, Body and the rest, from fluoddity.com) is not
part of the saved creature. `brightness` and `tonemapSoftness` are display
settings here, not part of a creature either. The original link is kept below
so that nothing is lost.

## Shimmy (added 2026-12-23)

Shared by Jensen from fluoddity.com as `Shared-Shimmy`. Display settings on
that link: brightness 0.948, tonemapSoftness 2.39. Its light block:

```
Signal_2_Signal2_3_Sensitivity_0.3478_Sensitivity2_0_Offset_0.638_Drift_0_Ratio_0.02_Softness_0.5109_UnlitGlow_0_Headlights_0_Strength_2.4783_Air_0.8913_Haze_0_Shadows_0.0978_Afterglow_0_Quality_3_HueDrag_0_HueShift_0_Saturation_1.0598_Tint_0_TintColor_16759142_Bounce_1_Bar_0.3478_BarColor_11061503_BarAngle_90_BarSpan_0.6413_BarOrbit_0_Sun_0.4348_SunColor_16767392_SunAngle_58.6957_SunSoftness_20.2174_SunOrbit_0_LampBrightness_4_BodyBrightness_0.8696_BodyColor_0.3152_Size_1.3505_Moonlight_0_Walls_1_WallGlow_0
```

Creature payload (`#b=`):

```
BAkBAAAAAGAOLe4_AAAAAAAA8D8BJusvvzU3UL7GYP2-EOCCP4zsE76SG4A-oEyZPQW-rr7ANAe_m4l9PgVMyb5Fnyk-9BNavyv9gz86yI4_AdwcP3KDPL9kuNS-uZkBPzJOO74jlWM_HBgPvyzny74ADn0_3cIOv6oycr14fog_GHSDP2Y4cz9gP3s_huF5v7YBIL_ZXzO_wWAkvbqdob37JrS-mAElP4nbEb_BbIO-2uspv6Okqz_JblE-dqIJwBmRET8vnEW-aK2BPlP-Yb_YJBi-D9igvqncND3aH5k-05Ilv-H9zr9UzB0_ZX5fv3tiQz8zFYe9DVcHPxACeL8mjIm_xnecv-1ia7_62xY9FiNYvbfGyjwejKC_cQ8DP7vwBb_F43e_pqnjvgsygz_oLZM--xCxP4cqFsB2Wg-9LpzNP-EECL9CpPa-2AVmP1k5aj9605ve9KYHQCILWchCFuI_Tm9605ve5D8rhxbZzvezP1nIQhaykOU_AAAAAAAAwD8hC1nIQhbSPwAAAAArh5Y_AAAAINnOx78AAAAAAAAAAII6b1sfzdE_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAOA_AAAAAAAAAAAWspCFLGTRPwAAAAAAAAAAAAAAAAAAAAAAAAAAAADwPwEAAAAAAAAAAAA
```
