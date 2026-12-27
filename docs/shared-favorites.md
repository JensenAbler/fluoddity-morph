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

## Webbed (added 2026-12-27)

Shared by Jensen from fluoddity.com as `Shared-Webbed`, the creature in Oops All Paperclips' (@OA_paperclips) X post of Oct 9 2026 ("Setting the Days since last Flabbergast sign back to 0 again").

Its light block (newer fluoddity.com links carry Brightness, TonemapSoftness and Bloom inside it):

```
Signal_8_Signal2_3_Sensitivity_0.6957_Sensitivity2_0_Offset_0.2174_Drift_0_Ratio_0.0978_Softness_0_UnlitGlow_0_Headlights_0_Strength_2.9565_Air_1.0435_Haze_0_Shadows_0.0652_Afterglow_0.226_Fog_0_FogResponse_2.4632_FogLimit_100_FogGrain_1_FogGlow_1.087_Quality_3_Alternate_2_HueDrag_0_HueShift_0_Saturation_1.2717_Tint_0_TintColor_16756819_Bounce_1_Bar_0.1739_BarColor_11061503_BarAngle_113.4783_BarSpan_0.6957_BarOrbit_0_Sun_3.087_SunColor_16767392_SunAngle_62.6087_SunSoftness_16.3043_SunOrbit_0_LampBrightness_0_BodyBrightness_2.3043_BodyColor_0.2935_Size_1.269_Moonlight_0.2174_Walls_1_WallGlow_0_Brightness_1.3293_TonemapSoftness_2.6565_Bloom_0.0326_BloomThreshold_0.9783_BloomRadius_1
```

Creature payload (`#b=`):

```
BAkBAAAAAKAYBO4_AAAAAAAA8D8BvsTaP3eZ4r8TVoi_TufOPVp7ST9evL6-Eq-Iv27Mkj9w_oo_xaevv5Y7WbyXr84-s7FlP4Ldiz5K9AQ__w41v6AuMUDoUrq_CJIUQPsJGb-pXAY_vESMvv0frr8AcwA_7pPsvsdyaL4HP5Q_iMXcvvjYzTwYwfU-JIQ4v-jGo75sDUS-Z2V6vx1hgj7UibG9Ci-EvwD_nD50Fos-5mMgP73tQb-YXl--Lcliv2DhoL70XRm_Rxf-vn1Iu7-Bw94-KEYIvvOB1L68Tim_QuMuP_aH4b0SL7y9kG0HPhoN1z5HSac_8ZfVP9dExz5e6PA_rkq8v3oqgT1OBqK9Vb0AvzIPzT1HpK--9XHAv-apDj9gZOG-IjeLP6gEQL-PrE-_9b3Jvuesfj4eQgA_eEylPlJukD_Axkk8bkNqvyeBSb8AAACg7XwMQAAAAKDGS8e_AAAAAKrx9D_2KFyPwvXIPwAAAICXbtI_AAAAoMQg4D8AAABACKzMPwAAAAAtsr0_AAAAQOF64D8AAAAAAAAAAJTjmFE9kss_AAAAAAAAAAAAAAAAAAAAALzpTW9608u_AAAAAAAAAACaSdT7JyrPPwAAAAAAAAAAAAAAAAAAAAAAAAAAAADwPxAAAAAAAgAAAAA
```

## Inchworm (added 2026-12-27)

Shared by Oops All Paperclips (@OA_paperclips) as `Shared-Inchworm`, in the "Project Link" reply to their X post of Dec 26 2026 ("Inchworms!"). Jensen asked to keep it.

Its light block (newer fluoddity.com links carry Brightness, TonemapSoftness and Bloom inside it):

```
Signal_8_Signal2_3_Sensitivity_0.6957_Sensitivity2_0_Offset_0.2274_Drift_0_Ratio_0.0978_Softness_0_UnlitGlow_0_Headlights_0_Strength_2.9565_Air_1.0435_Haze_0_Shadows_0.0652_Afterglow_0.226_Fog_0_FogResponse_2.4632_FogLimit_100_FogGrain_1_FogGlow_1.087_Quality_3_Alternate_2_HueDrag_0_HueShift_0_Saturation_1.2717_Tint_0_TintColor_16756819_Bounce_1_Bar_0.1739_BarColor_11061503_BarAngle_113.4783_BarSpan_0.6957_BarOrbit_0_Sun_3.087_SunColor_16767392_SunAngle_62.6087_SunSoftness_16.3043_SunOrbit_0_LampBrightness_0_BodyBrightness_2.3043_BodyColor_0.2935_Size_1.269_Moonlight_0.2174_Walls_1_WallGlow_0_Brightness_0.4391_TonemapSoftness_2.6565_Bloom_0.0435_BloomThreshold_1.5_BloomRadius_1
```

Creature payload (`#b=`):

```
BAkBAAAAAGAOLe4_AAAAAAAA8D8BtgYzv4ZWab499TC_zMxTP7p9Ur8O2T6-6OKuvrByn70u6vm-CvpAPnpEk74VWwU-yxpev8kXhD8l-WM_Y1I8PwMLnL8Tx_6-F7kjPyPaCr4W0TQ_tvL8vSiLML_6Fqs-3pa5vszTXL1404E_XKyJP1hmlz9wjTo_WNqcvgoInb9EsSG_0M8SvUS4t70yYZK-ey_APrHzp77QRdW9ji6Evwuy_j9qUp0-7HPjv4pWTT-lGDO9MHKNu2qSHr8wYUK9oEK0vtqn_jwwiGk-pVgov-T1LL_4xEY_U-VXv6tyND-VKoO9donkPiLUfr_OwFS_2FRxv_Sda7-Y_YW-tLdevViG3zzdIJS_Yz37PjnZ7r5i6DW_kLB9vteZcz7Gb3k-aPvrP2m2BMAqnAu9Et6-P5kWDr02bi4-kXlKP-tedj6RhSxkIQvpPyILWchCFuI_Tm9605ve5D_pJjEIrBzKP1nIQhaykOU_AAAAAAAAwD8hC1nIQhbSPwAAAAArh5Y_AAAAINnOx78AAAAAAAAAAAEoB8Abj-M_AAAAAAAAAAAAAAAAAAAAALzpTW9609s_AAAAAAAAAAAWspCFLGTRPwAAAAAAAAAAAAAAAAAAAAAAAAAAAADwPwEAAAAAAAAAAAA
```
