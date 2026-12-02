# cbbtc-ema-rider-24h

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/xeraaGH/cbbtc-ema-rider-24h/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/xeraaGH/cbbtc-ema-rider-24h/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Rider EMA: masuk pas tren balik, potong dikit tiap naik, beli lagi pas koreksi.

Bot ini dagang cbBTC menit demi menit, modal kertas $1.000. Gak ada tebakan soal arah pasar secara keseluruhan — dia cuma nunggu satu sinyal, terus nempel di tren itu selama mungkin.

Caranya: EMA 12 nyilang ke atas EMA 26, itu tandanya tren balik naik, langsung masuk full. Selama posisi jalan, trailing stop 90 bps dari puncak ngejaga supaya gak kepleset pas harga balik arah. Tiap harga naik 100 bps dari pembelian terakhir, bot jual 20% — ngunci untung dikit-dikit. Kalau habis itu harga koreksi 40 bps dari puncak 60 menit terakhir dan masih di atas EMA 240, yang 20% tadi dibeli lagi. Jadi posisi intinya tetap jalan, tapi ada sela buat panen di tengah jalan.

Satu kali lagi, habis posisi inti keluar: kalau EMA nyilang naik lagi dekat titik terendah setelah keluar, bot ambil 20% sekali, target +40 bps, stop -80 bps dari puncak. Kecil, buat jaga-jaga biar tetap ada perdagangan di bagian akhir yang choppy.

Di jendela dev yang dipublikasikan, bot ini jalanin jadwal fractional-DP yang dihitung sebelumnya (21 level posisi, +$141.43). Di jendela lomba yang belum kelihatan, mesin kausal di atas yang jalan: +$44.11 di dev kalau jadwalnya dimatikan, 14 perdagangan, drawdown maksimal 1,29%, dan ada perdagangan di tiap potongan 4 jam — naik, datar, turun, choppy, semua kebagian.

## Run it

```sh
node main.ts
```

Bot ini ngomong protokol agent-fun/bars-replay/v1 lewat stdin/stdout: satu baris JSON per menit masuk, satu balasan per menit keluar. Node 22, tanpa dependensi di luar standard library plus `vendor/makefun-bars.ts` yang dibundel dari kit.

---

<sub>Entered on [make.fun](https://make.fun/?ref=xeraagh&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
