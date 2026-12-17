# Alur Bisnis Nathara HSE — Versi Bahasa Sehari-hari

> Dokumen ini untuk staf HSE yang memakai aplikasi, bukan untuk programmer.
> Isinya menceritakan 8 alur kerja: **apa yang dilakukan orang → apa yang terjadi berikutnya → apa hasil akhirnya**.
> Versi teknis lengkap (nama kode, aturan database, daftar file) disimpan di `plan/sa_hse_0023_alur_bisnis_teknis.md`.

---

## Siapa yang bisa memakai aplikasi

- **Administrator HSE** (orang dengan peran admin dan cakupan HSE) bisa membuka semua halaman bisnis: insiden, HIRA, CAPA, inspeksi, orang/pelatihan/APD, dokumen, peralatan.
- **Pengguna umum** hanya bisa membuka halaman umum seperti dashboard dan notifikasi. Halaman bisnis tetap terkunci untuk mereka.
- **Orang lain** (peran atau cakupannya bukan admin HSE) akan melihat pesan "tidak punya akses" saat mencoba membuka halaman bisnis.
- Selain orang, ada **kunci akses sistem** (API key): dipakai aplikasi lain untuk terhubung dengan hak terbatas, misalnya hanya boleh membaca data insiden.

## Kamus kecil

| Istilah yang mungkin muncul | Arti sehari-hari |
|---|---|
| Status | Label keadaan data, misalnya "baru dilaporkan" atau "selesai". |
| Kunci akses (API key) | Kata sandi khusus untuk aplikasi lain, bukan untuk orang. |
| Penyimpanan file | Tempat file dokumen dan lampiran disimpan (layanan R2). |
| Organisasi (tenant) | Perusahaan/organisasi pemilik data. |
| 400 | Isian tidak valid (misalnya status tidak dikenal). |
| 401 | Belum masuk (login). |
| 403 | Sudah masuk, tetapi tidak punya hak. |
| 404 | Data tidak ditemukan atau bukan milik organisasimu. |
| 409 | Bentrok data (misalnya token QR sudah kedaluwarsa). |
| 500 | Kesalahan sistem, termasuk saat aturan data dilanggar. |
| 503 | Layanan pendukung belum siap (penyimpanan file, login, atau AI). |

## Tiga hal yang berlaku di hampir semua alur

1. **Sistem tidak memaksa urutan status.** Kamu bisa memindahkan status ke mana saja selama nama statusnya dikenal. Urutan yang "wajar" hanyalah kebiasaan kerja, bukan aturan yang dikunci sistem.
2. **Hanya sedikit aturan yang benar-benar dijaga ketat.** Contoh: inspeksi tidak bisa "ditutup" sebelum ditandai terkunci. Selebihnya terserah pengguna.
3. **Menghapus berarti menyembunyikan.** Untuk insiden, dokumen, orang, dan peralatan, data yang dihapus tidak tampil lagi di daftar, tetapi tidak benar-benar hilang dari database.

---

# Alur 1 — Insiden

**Ini tentang apa:** mencatat kejadian HSE (kecelakaan, hampir kecelakaan, kerusakan, pencemaran, dan sejenisnya), lalu memperbarui status penanganannya.

**Siapa yang melakukan:** Administrator HSE, atau aplikasi lain lewat kunci akses yang punya hak insiden.

### Ceritanya

1. Staf membuka **menu Insiden** → daftar insiden muncul, bisa disaring berdasarkan status.
2. Staf menekan **Buat** → mengisi formulir (jenis kejadian, tingkat keparahan, tanggal, lokasi, orang yang terlibat) → menyimpan. Insiden baru otomatis berstatus **"baru dilaporkan"**.
3. Staf membuka **satu insiden** → halaman rincian menampilkan data dan tombol-tombol status.
4. Staf memilih **status baru** → perubahan langsung tersimpan. Tidak ada urutan yang dipaksa: dari "baru dilaporkan" langsung ke "selesai" pun bisa.
5. Staf memperbaiki **isi data** (deskripsi, tingkat keparahan, langkah pencegahan) → tersimpan selama isiannya valid.
6. Staf menekan **Ekspor** → mendapat berkas PDF atau CSV.
7. Staf menekan **Hapus** (bila punya hak) → insiden hilang dari daftar, tetapi tidak terhapus permanen.
8. Bila perlu tindakan perbaikan, staf membuat **CAPA secara manual** (lihat Alur 3) dan menautkannya ke insiden. Sistem tidak membuat CAPA otomatis.

### Status yang mungkin terlihat

| Istilah di layar | Artinya |
|---|---|
| Baru dilaporkan | Kejadian baru dicatat, belum ditangani. |
| Sedang diselidiki | Sedang dicari penyebab dan dampaknya. |
| Menunggu ditinjau | Hasil penyelidikan menunggu persetujuan. |
| Selesai | Penanganan dinyatakan tuntas. |
| Dibuka lagi | Kasus diaktifkan kembali setelah sempat selesai. |

Jenis kejadian: cedera, penyakit, hampir kecelakaan, kerusakan barang, pencemaran lingkungan, keamanan, lain-lain. Tingkat keparahan: hanya P3K, bantuan medis, kehilangan hari kerja, meninggal, tanpa cedera.

### Diagram

```mermaid
flowchart TD
  A["Buka menu Insiden"] --> B["Buat insiden baru"]
  B --> C["Baru dilaporkan"]
  C --> D["Buka rincian"]
  D --> E["Ubah status"]
  E --> F["Sedang diselidiki"]
  F --> G["Menunggu ditinjau"]
  G --> H["Selesai"]
  H --> I["Dibuka lagi"]
  D --> J["Ekspor PDF atau CSV"]
  D --> K["Hapus dari daftar"]
  E -.-> L["Bebas lompat status"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A,B awal
  class C,E,F,G,I berjalan
  class H selesai
  class D,J,K,L info
```

### Hasil akhir

Satu catatan insiden yang lengkap dengan status terbaru, bisa diekspor, dan bisa ditautkan ke CAPA buatan manual.

### Catatan penting

- Tidak ada status "investigasi selesai", "disetujui", "ditolak", atau "terlambat" di sistem ini.
- Tidak ada notifikasi otomatis dan tidak ada tanda tangan untuk insiden di versi ini.
- Kalau ada aturan database yang dilanggar, pesan yang muncul adalah "kesalahan sistem", bukan penjelasan yang ramah.

---

# Alur 2 — HIRA (Penilaian Bahaya / HazID)

**Ini tentang apa:** menilai bahaya di tempat kerja, memutuskan hasil tinjauannya, dan mengelola tanda tangan pengesahan.

**Siapa yang melakukan:** Administrator HSE; penandatangan internal (orang di dalam organisasi) dan eksternal. Catatan: **aksi menandatangani belum tersedia di aplikasi versi ini**.

### Ceritanya

1. Staf membuka **menu HIRA** → daftar penilaian bahaya.
2. Staf membuat atau mengedit penilaian: mengisi daftar bahaya, tingkat risiko, dan jawaban ketersediaan APD (ya / tidak / tidak berlaku).
3. Staf menentukan **hasil tinjauan**: menunggu, disetujui, atau ditolak. Nilai ini bisa diubah bolak-balik.
4. Staf menyiapkan **revisi tanda tangan**: nomor revisi dinaikkan setiap kali dokumen perlu ditandatangani ulang.
5. Staf melihat **daftar penandatangan**: siapa yang sudah tanda tangan, berapa dari total, revisi berapa yang berlaku, dan apakah dokumennya terkunci.
6. Bila **isi penilaian diubah** setelah ada yang tanda tangan → sistem otomatis membatalkan tanda tangan lama dan file lampirannya. Penandatangan harus tanda tangan ulang. Ini satu-satunya hal yang berjalan otomatis di alur ini.
7. Staf mengekspor versi PDF bila perlu.

### Status yang mungkin terlihat

| Istilah di layar | Artinya |
|---|---|
| Menunggu | Hasil tinjauan belum diputuskan. |
| Disetujui | Penilaian diterima. |
| Ditolak | Penilaian ditolak, perlu diperbaiki. |
| Penandatangan internal | Orang dari dalam organisasi. |
| Penandatangan eksternal | Orang dari luar organisasi. |
| APD: ya / tidak / tidak berlaku | Jawaban ketersediaan alat pelindung diri. |
| Terkunci | Dokumen ditandai tidak boleh diubah. |

### Diagram

```mermaid
flowchart TD
  A["Buka menu HIRA"] --> B["Buat atau edit penilaian"]
  B --> C["Isi bahaya dan risiko"]
  C --> D["Tentukan hasil tinjauan"]
  D --> E["Siapkan revisi tanda tangan"]
  E --> F["Lihat daftar penandatangan"]
  F --> G["Progres tanda tangan"]
  B --> H["Isi penilaian diubah"]
  H --> I["Tanda tangan lama dibatalkan"]
  I --> E
  B --> J["Ekspor PDF"]
  F -.-> K["Aksi tanda tangan belum tersedia"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A,B awal
  class C,D,E,F,G,H berjalan
  class I selesai
  class J,K info
```

### Hasil akhir

Penilaian bahaya yang tersimpan dengan keputusan tinjauan, nomor revisi, dan daftar tanda tangan yang selalu mengikuti isi terbaru.

### Catatan penting

- Status "disetujui" **tidak mengunci** tanda tangan; tanda tangan tetap bisa berubah.
- Tanda "terkunci" hanya ditampilkan, tidak benar-benar menghalangi pengubahan data.
- Batas waktu permintaan tanda tangan hanya ditampilkan; lewat batas tidak mengubah status apa pun.
- Tidak ada aksi menolak tanda tangan.

---

# Alur 3 — CAPA (Tindakan Perbaikan)

**Ini tentang apa:** mencatat tindakan perbaikan/penyelesaian masalah, memantau pengerjaannya, dan memeriksa hasilnya.

**Siapa yang melakukan:** Administrator HSE, atau kunci akses dengan hak CAPA.

### Ceritanya

1. Staf membuka **menu CAPA** → daftar tindakan perbaikan.
2. Staf menekan **Buat** → mengisi masalah yang harus diperbaiki, tingkat keparahan, sumber temuan (inspeksi, insiden, hampir kecelakaan, observasi, audit, JSHA, lain-lain), penanggung jawab, dan tenggat waktu.
3. Staf membuka **rincian CAPA** → memperbarui status seiring pekerjaan berjalan.
4. Setelah pekerjaan selesai, staf mengisi **pemeriksa**, **catatan pemeriksaan**, dan **tanggal selesai**. Sistem tidak memaksa pemeriksaan walaupun kotak "perlu pemeriksaan" dicentang.
5. Staf mencetak atau mengekspor CAPA, dan membuka **laporan**: aging (umur CAPA), per penanggung jawab, per sumber, dan yang terlambat.
6. CAPA yang belum selesai (terbuka, sedang dikerjakan, menunggu pemeriksaan) otomatis dihitung sebagai **temuan kepatuhan yang belum tuntas**.

### Status yang mungkin terlihat

| Istilah di layar | Artinya |
|---|---|
| Terbuka | Baru dibuat, belum dikerjakan. |
| Sedang dikerjakan | Sedang ditangani. |
| Menunggu pemeriksaan | Pekerjaan selesai, menunggu diperiksa. |
| Selesai | Sudah diperiksa dan ditutup. |
| Dibatalkan | Tidak dilanjutkan. |

Tingkat keparahan: rendah, sedang, tinggi, kritis.

### Diagram

```mermaid
flowchart TD
  A["Buka menu CAPA"] --> B["Buat CAPA"]
  B --> C["Terbuka"]
  C --> D["Sedang dikerjakan"]
  D --> E["Menunggu pemeriksaan"]
  E --> F["Selesai"]
  C --> G["Dibatalkan"]
  D --> G
  E --> G
  E --> H["Isi pemeriksa dan tanggal"]
  F --> I["Cetak atau ekspor"]
  F --> J["Bisa dibuka lagi"]
  C -.-> K["Belum selesai jadi temuan kepatuhan"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef ditolak fill:#ffebee,stroke:#c62828,color:#b71c1c
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A,B awal
  class C,D,E,H berjalan
  class F selesai
  class G ditolak
  class I,J,K info
```

### Hasil akhir

Catatan CAPA yang rapi beserta laporan umur, penanggung jawab, sumber, dan keterlambatan.

### Catatan penting

- Tidak ada status "ditolak", "terverifikasi", atau "terlambat"; terlambat hanya dihitung dari laporan, bukan status.
- Melewati tenggat **tidak** mengubah status.
- CAPA tidak bisa dihapus.

---

# Alur 4 — Inspeksi

**Ini tentang apa:** mengisi daftar periksa inspeksi lapangan sampai inspeksi dinyatakan selesai.

**Siapa yang melakukan:** Administrator HSE, atau kunci akses dengan hak inspeksi.

### Ceritanya

1. Staf membuka **menu Inspeksi** → daftar inspeksi.
2. Staf menekan **Buat** → inspeksi baru tersimpan sebagai **draf**.
3. Staf mengisi daftar periksa → status berubah menjadi **sedang berjalan**.
4. Setelah lengkap, staf mengirim → status **sudah dikirim**.
5. Untuk **menutup** inspeksi, staf harus menandai inspeksi **terkunci** terlebih dahulu. Ini satu-satunya aturan keras di alur ini: kalau belum terkunci, sistem menampilkan kesalahan.
6. Staf bisa mengubah status lagi setelah ditutup bila memang perlu (tanda terkunci tetap tersimpan).
7. Staf mengekspor PDF/CSV.

### Status yang mungkin terlihat

| Istilah di layar | Artinya |
|---|---|
| Draf | Masih disusun, belum diisi. |
| Sedang berjalan | Sedang diisi. |
| Sudah dikirim | Isian selesai dikirim. |
| Ditutup | Inspeksi dinyatakan final (wajib terkunci). |
| Terkunci | Isian tidak akan diubah lagi. |

### Diagram

```mermaid
flowchart TD
  A["Buka menu Inspeksi"] --> B["Buat inspeksi baru"]
  B --> C["Draf"]
  C --> D["Sedang berjalan"]
  D --> E["Sudah dikirim"]
  E --> F["Ingin ditutup"]
  F --> G["Wajib terkunci dulu"]
  G --> H["Ditutup"]
  F -.-> I["Belum terkunci muncul kesalahan"]
  H --> J["Bisa diubah lagi"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef ditolak fill:#ffebee,stroke:#c62828,color:#b71c1c
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A,B,C,D,E awal
  class F,G berjalan
  class H selesai
  class I ditolak
  class J info
```

### Hasil akhir

Catatan inspeksi dengan status dan riwayat pengiriman/penutupan, siap diekspor.

### Catatan penting

- Tidak ada status "disetujui", "ditolak", atau "terlambat".
- Menutup inspeksi **tidak** mewajibkan tanggal dan nama penutup diisi.
- Inspeksi tidak bisa dihapus.

---

# Alur 5 — Orang, Pelatihan, dan APD

**Ini tentang apa:** mengelola data pekerja, catatan pelatihan, dan barang alat pelindung diri.

**Siapa yang melakukan:** Administrator HSE, atau kunci akses dengan hak terkait; sebagian pemeriksaan masa berlaku dijalankan otomatis oleh sistem.

### Ceritanya

1. Staf membuka **menu Orang** → menambah pekerja → status **aktif**. Bisa diubah menjadi **nonaktif** atau **berhenti** (dengan tanggal berhenti).
2. Staf membuka **menu Pelatihan** → mencatat pelatihan yang diikuti, sumber sertifikat, dan **tanggal kedaluwarsanya**.
3. Staf membuka **menu APD** → mencatat barang: **di gudang**, **dibagikan**, **dikembalikan**, sampai **rusak/tidak bisa dipakai**, **dibuang**, atau **kedaluwarsa**.
4. Staf mencetak **badge**, **sertifikat**, atau **kartu dompet** untuk pekerja.
5. Pemeriksa kepatuhan otomatis membaca tanggal kedaluwarsa pelatihan dan APD → menandai **menunggu / hampir jatuh tempo / terlambat** untuk ditindaklanjuti.

### Status yang mungkin terlihat

| Bagian | Istilah di layar | Artinya |
|---|---|---|
| Orang | Aktif / nonaktif / berhenti | Masih bekerja / sementara tidak aktif / sudah tidak bekerja. |
| Pelatihan | Terdaftar / hadir / tidak hadir / batal | Kehadiran di kelas pelatihan. |
| APD | Di gudang / dibagikan / dikembalikan | Posisi barang. |
| APD | Tidak bisa dipakai / dibuang / kedaluwarsa | Kondisi barang sudah tidak layak. |
| Pemeriksaan APD | Lulus / gagal / tidak berlaku | Hasil pemeriksaan kondisi APD. |

### Diagram

```mermaid
flowchart TD
  A["Buka menu Orang dan APD"] --> B["Data orang"]
  A --> C["Catatan pelatihan"]
  A --> D["Barang APD"]
  A --> E["Cetak badge dan sertifikat"]
  B --> F["Aktif, nonaktif, berhenti"]
  C --> G["Sertifikat dan kedaluwarsa"]
  D --> H["Gudang sampai dibuang"]
  G --> I["Pemeriksa kepatuhan"]
  H --> I
  I --> J["Menunggu atau terlambat"]
  D -.-> K["Menu APD belum tersedia"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A awal
  class B,C,D,F,G,H berjalan
  class E,I,J selesai
  class K info
```

### Hasil akhir

Data pekerja yang lengkap dengan riwayat pelatihan dan APD, plus tanda peringatan dini ketika masa berlaku habis.

### Catatan penting

- Pembagian APD, pemeriksaan APD, dan pendaftaran kelas pelatihan **belum punya menu** di versi ini walaupun datanya sudah ada di database.
- Tanda tangan pada data orang belum bisa diunggah lewat aplikasi ini.
- Menambah badge butuh hak kelola data orang.
- Masih perlu dipastikan: apakah orang yang sudah berhenti tetap dihitung dalam pemeriksaan kepatuhan.

---

# Alur 6 — Dokumen, Kepatuhan, Jurnal, dan Laporan

**Ini tentang apa:** mengelola dokumen HSE, kewajiban kepatuhan, jurnal, dan laporan berkala.

**Siapa yang melakukan:** Administrator HSE untuk pengelolaan, ditambah **sistem penjadwal** yang menghitung kepatuhan dan menjalankan laporan.

### Ceritanya

1. **Dokumen:** staf membuat dokumen → status **draf** → bisa **sedang ditinjau** → **diterbitkan** → **diarsipkan**. File dokumen bisa diunduh dari penyimpanan.
2. **Jurnal:** staf menulis jurnal → **draf** → **dikirim** → **diarsipkan**.
3. **Kewajiban kepatuhan:** staf mencatat kewajiban (misalnya audit berkala) → **aktif**, bisa **dijeda** atau **diarsipkan**.
4. **Pemeriksa otomatis terjadwal** menghitung status tiap kewajiban: **menunggu, sudah dijadwalkan, sedang dikerjakan, selesai, terlambat, hampir jatuh tempo**. Bisa juga mengirim peringatan, ringkasan, dan eskalasi.
5. **Laporan:** staf mengatur definisi dan jadwal laporan → sistem menjalankannya: **menunggu antrean → sedang berjalan → berhasil / gagal** → lalu **dikirim lewat email** dengan lampiran PDF.

### Status yang mungkin terlihat

| Bagian | Istilah di layar | Artinya |
|---|---|---|
| Dokumen | Draf / sedang ditinjau / diterbitkan / diarsipkan | Belum jadi / sedang diperiksa / berlaku / tidak dipakai lagi. |
| Jurnal | Draf / dikirim / diarsipkan | Belum dikirim / sudah dikirim / disimpan. |
| Kewajiban | Aktif / dijeda / diarsipkan | Berjalan / sementara berhenti / tidak dipakai. |
| Status kepatuhan | Menunggu / dijadwalkan / dikerjakan / selesai | Progres pemenuhan. |
| Status kepatuhan | Terlambat / hampir jatuh tempo | Lewat tenggat / mendekati tenggat. |
| Status kepatuhan | Dikecualikan / tidak berlaku | Tidak perlu dipenuhi. |
| Laporan | Menunggu antrean / berjalan / berhasil / gagal | Progres pembuatan laporan. |
| Pengiriman | Menunggu / masuk antrean / terkirim / gagal | Progres pengiriman email. |

### Diagram

```mermaid
flowchart TD
  A["Buka menu Dokumen dan Laporan"] --> B["Dokumen"]
  A --> C["Jurnal"]
  A --> D["Kewajiban kepatuhan"]
  A --> E["Laporan terjadwal"]
  B --> F["Draf sampai diarsipkan"]
  C --> G["Draf, dikirim, diarsipkan"]
  D --> H["Aktif atau dijeda"]
  H --> I["Pemeriksa otomatis"]
  I --> J["Status kepatuhan"]
  J --> K["Peringatan dikirim"]
  E --> L["Antrean sampai terkirim"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A awal
  class B,C,D,E,H,I berjalan
  class F,G,J,K,L selesai
```

### Hasil akhir

Dokumen dan jurnal tersimpan, status kepatuhan selalu diperbarui otomatis, dan laporan terjadwal terkirim lewat email.

### Catatan penting

- **Hati-hati:** menu "Compliance" untuk sebagian data sebenarnya menampilkan **data dokumen**. Kewajiban kepatuhan dikelola di menu terpisah.
- Membuat versi dokumen baru, konfirmasi baca dokumen, dan peninjauan dokumen **belum punya menu** di versi ini.
- Asisten AI untuk jurnal mati secara bawaan; kalau dipakai, akan muncul pesan "layanan belum siap" (503).
- File dokumen diunduh lewat aplikasi; tautan langsung dari luar tidak diberikan.

---

# Alur 7 — Peralatan

**Ini tentang apa:** mengelola daftar peralatan HSE, kondisinya, label QR, dan jadwal perawatannya.

**Siapa yang melakukan:** Administrator HSE, atau kunci akses dengan hak peralatan; pemeriksa perawatan berjalan otomatis oleh sistem.

### Ceritanya

1. Staf membuka **menu Peralatan** → daftar peralatan.
2. Staf menambah atau mengedit peralatan → status awal **siap dipakai**.
3. Staf mengubah kondisi: **tidak bisa dipakai**, **sedang diperbaiki**, **hilang**, atau **tidak dipakai lagi** (bisa kembali ke **siap dipakai** kapan saja).
4. Staf mencetak atau membaca **label QR** peralatan. Token QR punya masa berlaku; kalau kedaluwarsa, muncul pesan bentrok (409).
5. **Pemeriksa perawatan otomatis** menghitung jadwal servis: **dijeda, perlu disiapkan, akan datang, jatuh tempo, terlambat** → lalu memasukkan perbaikan ke antrean otomatis.
6. Staf mengekspor daftar peralatan dan riwayat inspeksinya.

### Status yang mungkin terlihat

| Bagian | Istilah di layar | Artinya |
|---|---|---|
| Peralatan | Siap dipakai / tidak bisa dipakai / sedang diperbaiki / hilang / tidak dipakai lagi | Kondisi barang. |
| Kepemilikan | Milik sendiri / sewa / leasing | Asal barang. |
| Kondisi saat dikembalikan | Baik / cukup / rusak / tidak bisa dipakai | Hasil pemeriksaan. |
| Perintah perbaikan | Dibuka, ditugaskan, dikerjakan, menunggu suku cadang, diperbaiki, diperiksa, selesai, dibatalkan | Progres perbaikan. |
| Jadwal servis | Dijeda / perlu disiapkan / akan datang / jatuh tempo / terlambat | Hitungan otomatis dari tanggal servis. |

### Diagram

```mermaid
flowchart TD
  A["Buka menu Peralatan"] --> B["Daftar peralatan"]
  B --> C["Siap dipakai"]
  C --> D["Tidak bisa dipakai"]
  C --> E["Sedang diperbaiki"]
  C --> F["Hilang"]
  C --> G["Tidak dipakai lagi"]
  D --> H["Bisa kembali siap"]
  E --> H
  F --> H
  G --> H
  H --> C
  B --> I["Cetak label QR"]
  B --> J["Ekspor daftar"]
  E -.-> K["Servis jatuh tempo masuk antrean"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef ditolak fill:#ffebee,stroke:#c62828,color:#b71c1c
  classDef info fill:#f3e5f5,stroke:#6a1b9a,color:#4a148c
  class A,B awal
  class C,E,H berjalan
  class D,F,G ditolak
  class I,J,K info
```

### Hasil akhir

Daftar peralatan yang selalu menunjukkan kondisi terbaru, label QR yang bisa dicetak, dan perawatan yang otomatis masuk antrean.

### Catatan penting

- Peminjaman/pengembalian dan perintah perbaikan **belum punya menu** di versi ini walaupun aturan datanya sudah ada (satu peminjaman terbuka per barang).
- Status "hilang" bukan status resmi; sistem memakai tanda centang "hilang".
- Label QR masih berupa data mentah (JSON), belum PDF.

---

# Alur 8 — Akses dan Pengguna (Login SSO)

**Ini tentang apa:** bagaimana orang masuk ke aplikasi, siapa yang boleh masuk ke halaman bisnis, dan kapan sesinya berakhir.

**Siapa yang melakukan:** setiap pengguna, sistem login perusahaan (SSO), dan sistem aplikasi.

### Ceritanya

1. Orang membuka aplikasi → diarahkan ke **halaman masuk**.
2. Menekan **Masuk** → dialihkan ke **halaman login perusahaan** (satu pintu untuk semua aplikasi).
3. Setelah login berhasil → kembali ke aplikasi → aplikasi memeriksa identitas (email, nama) dan **peran/cakupan**.
4. Kalau perannya **Administrator HSE** → masuk penuh ke halaman bisnis. Sesi berlaku **12 jam**.
5. Kalau **pengguna umum** → hanya halaman umum (dashboard, notifikasi).
6. Kalau bukan admin HSE dan mencoba halaman bisnis → **ditolak (403)** dengan pesan hubungi admin.
7. Selama dipakai, kalau sisa waktu sesi **kurang dari 6 jam**, sesi otomatis diperpanjang.
8. Menekan **Keluar** → sesi dihapus. Atau setelah 12 jam → diminta masuk ulang.

### Status yang mungkin terlihat

| Istilah | Artinya |
|---|---|
| Belum masuk | Belum ada sesi. |
| Sedang login | Sudah dialihkan ke halaman login perusahaan. |
| Sudah masuk | Sesi aktif, berlaku 12 jam. |
| Sesi diperpanjang | Sisa waktu kurang dari 6 jam, otomatis ditambah. |
| Sesi habis | Lewat 12 jam, harus masuk ulang. |
| Sudah keluar | Sesi dihapus. |
| Ditolak | Sudah login tetapi bukan admin HSE, atau data akun tidak lengkap. |

### Diagram

```mermaid
flowchart TD
  A["Buka aplikasi"] --> B["Klik masuk"]
  B --> C["Login perusahaan"]
  C --> D["Periksa identitas dan peran"]
  D --> E["Administrator HSE"]
  D --> F["Pengguna umum"]
  D --> G["Bukan admin HSE"]
  E --> H["Akses penuh 12 jam"]
  H --> I["Diperpanjang otomatis"]
  H --> J["Keluar atau sesi habis"]
  F --> K["Halaman umum saja"]
  G --> L["Ditolak 403"]

  classDef awal fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
  classDef berjalan fill:#fff8e1,stroke:#f9a825,color:#5d4037
  classDef selesai fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
  classDef ditolak fill:#ffebee,stroke:#c62828,color:#b71c1c
  class A,B,C,D awal
  class E,F,H,I berjalan
  class K,J selesai
  class G,L ditolak
```

### Hasil akhir

Sesi masuk yang aman dan pembatasan jelas: hanya admin HSE yang bisa mengelola data bisnis.

### Catatan penting

- Tidak ada verifikasi dua langkah (MFA), undangan pengguna, atau mode kiosk di versi ini.
- Tidak ada daftar pencabutan sesi: sesi berakhir karena waktu habis atau keluar sendiri.
- Penempatan pengguna ke organisasi tertentu dilakukan lewat database oleh admin, bukan lewat menu aplikasi.
- Halaman undangan/verifikasi/kiosk lama sudah ditutup.

---

# Ringkasan 8 Alur (satu kalimat)

| # | Alur | Ringkasan |
|---|---|---|
| 1 | Insiden | Staf mencatat insiden, lalu bebas memindahkan statusnya (baru dilaporkan → diselidiki → ditinjau → selesai → dibuka lagi); CAPA tidak otomatis. |
| 2 | HIRA | Staf menilai bahaya, memutuskan tinjauan, dan mengelola revisi tanda tangan; mengubah isi otomatis membatalkan tanda tangan lama; aksi tanda tangan belum tersedia. |
| 3 | CAPA | Staf membuat tindakan perbaikan dan memindahkan statusnya (terbuka → dikerjakan → menunggu pemeriksaan → selesai atau dibatalkan); yang belum selesai dihitung sebagai temuan kepatuhan. |
| 4 | Inspeksi | Staf mengisi inspeksi (draf → berjalan → dikirim → ditutup); satu aturan keras: harus terkunci sebelum ditutup. |
| 5 | Orang/Pelatihan/APD | Staf mengelola data pekerja, pelatihan, dan APD; masa berlaku yang habis ditandai otomatis oleh pemeriksa kepatuhan. |
| 6 | Dokumen/Kepatuhan/Jurnal/Laporan | Staf mengelola dokumen, jurnal, dan kewajiban; pemeriksa otomatis memperbarui status kepatuhan; laporan terjadwal dikirim lewat email. |
| 7 | Peralatan | Staf mengubah kondisi peralatan dan mencetak label QR; pemeriksa otomatis menjadwalkan perawatan yang jatuh tempo. |
| 8 | Akses | Masuk lewat login perusahaan; admin HSE mendapat akses penuh 12 jam (diperpanjang otomatis), pengguna umum hanya halaman umum, yang lain ditolak. |

# Hal yang belum ada di versi ini (supaya tidak bingung)

- **Insiden:** tidak ada status "disetujui/ditolak/terlambat", tidak ada notifikasi otomatis, tidak ada tanda tangan.
- **HIRA:** belum ada aksi menandatangani atau menolak tanda tangan; belum ada status dokumen seperti "draf/terkirim/tertanda/selesai".
- **CAPA:** belum ada status "ditolak/terverifikasi/terlambat"; langkah penyelesaian belum punya menu.
- **Inspeksi:** belum ada status "disetujui/ditolak/terlambat".
- **Orang/Pelatihan/APD:** belum ada menu pembagian APD, pemeriksaan APD, dan kehadiran kelas pelatihan.
- **Dokumen:** belum ada menu versi dokumen baru, konfirmasi baca, dan peninjauan dokumen.
- **Peralatan:** belum ada menu peminjaman, perintah perbaikan, dan inspeksi peralatan.
- **Akses:** belum ada MFA, undangan, kiosk, atau pencabutan sesi.

---

*Ditulis ulang oleh SA-HSE dalam bahasa sehari-hari. Versi teknis tetap tersedia di `plan/sa_hse_0023_alur_bisnis_teknis.md`. Tidak ada perubahan kode, tidak ada commit.*
