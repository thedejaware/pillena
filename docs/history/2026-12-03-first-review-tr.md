# İki fikir — değerlendirme (2026-12-03)

## Kısa cevap

- İkisi de yapılabilir. İkisi de kişisel araç, ürün değil.
- Önce **ilaç takip**. Gerçek günlük ihtiyaç. İş küçük. Voicetal'deki ses bilgini kullanır.
- **Sesli fikir** için kod yazmadan başla. Remote Control + Obsidian yeter. Sunucu şimdilik gereksiz.
- Uyarı: Voicetal henüz App Store'da değil. Bu ikisi Voicetal'i geciktirmesin. Her birine sabit süre koy (ör. 2 akşam).

---

## Fikir 1: Sesli fikir → agent team → Obsidian

### Adım 0 — bugün, kod yok (~30 dk)

- Laptopta Claude Code açık kalır. Remote Control açılır.
  (Remote Control = telefondaki Claude uygulamasından laptoptaki oturuma yazmak.)
- Telefonda klavyenin mikrofonuyla konuşursun. Metin oturuma gider.
- Claude fikri `idea-brainstormer` veya `/agent-teams` ile inceler.
- Sonucu `ObsidianBrain/wiki/ideas/<tarih>-<slug>.md` dosyasına yazar. INDEX ve LOG güncellenir.
- Eksik: laptop uyursa çalışmaz. "Keep awake" ayarı veya `caffeinate` gerekir.

### Adım 1 — gerekirse (~1 akşam): Telegram bot

Laptopta çalışan küçük bir Node script:

1. Telefondan Telegram'a sesli not veya yazı atarsın.
2. Script sesi Deepgram ile yazıya çevirir (Voicetal'den anahtarın var).
3. Script `claude -p "..."` çalıştırır. (Headless mode = ekransız, tek komutla Claude.)
4. Claude raporu Obsidian'a yazar.
5. Bot sana 5 satırlık özet ve dosya adını geri yollar.

Neden Telegram: sesli not, bildirim ve geçmiş hazır. Telefon uygulaması yazmana gerek yok.

### Notion mu, Obsidian mı?

- Öneri: **sadece Obsidian.** Beyin zaten orada. INDEX/LOG kuralları hazır.
- İki yere yazmak = iki sistemi senkron tutmak. Bu sorun çıkarır.
- Telefondan okumak için: Obsidian mobil + vault'u git ile senkronla.
  (iCloud değil. iCloud laptopu ısıtıyordu — icloud-move notu.)
- Notion'u ancak Obsidian mobil yetmezse ekle.

### Sunucu

- Şimdilik gerek yok. Laptop yeter.
- Gerekirse: küçük VPS (Hetzner ~5 €/ay) veya evde Mac mini.
- Senkron: vault'u private git repo yap. Laptop ve sunucu her 5 dk `git pull/push` yapar.
- Sunucuda gerekenler: Claude Code login, `~/.claude/skills` ve `~/.claude/agents` kopyası, maliyet takibi.

---

## Fikir 2: İlaç takip — sesli arama

### İlk sürüm: telefon araması (cihaz yok)

- Belirlediğin saatte sistem eşini telefonla arar.
- Sesli AI kısa konuşur: "Akşam ilacını aldın mı?"
- "Aldım" derse: o ilaç o gün **alındı** olur. O gün bir daha sormaz.
- Cevap yoksa veya "sonra" derse: 20 dk sonra tekrar arar. En fazla 3 kez.
- 3 kez de olmazsa: sana Telegram/WhatsApp mesajı gelir.

### Parçalar

| Parça | Seçenek |
|---|---|
| Zamanlayıcı | Railway cron veya Node `node-cron` |
| Giden arama | Twilio (numara + arama) |
| Sesli AI | Hazır: Vapi / Retell / ElevenLabs Agents. Ya da kendi pipeline'ın (Deepgram + LLM + TTS) |
| Kayıt | Supabase tablo: `doses(date, medicine, time, status, attempts)` |
| Ayarlar | Telegram komutları veya basit web sayfası: ilaç ekle, saat değiştir |

- Hazır platformla 1-2 akşamda çalışır. Kendi pipeline'ın daha ucuz ama daha uzun sürer.
- Türkçe konuşursa: STT/TTS Türkçe kalitesini önce test et.
- Tahmini maliyet: günde 2-3 kısa arama → ayda yaklaşık 5–15 $. BAE numarasına arama fiyatını Twilio'da kontrol et.

### "Jarvis" cihaz — sonra

- Salona cihaz: Raspberry Pi + mikrofon/hoparlör, ya da eski bir telefon/tablet.
- Zor kısımlar: sürekli dinleme (wake word = "Hey Jarvis" gibi uyandırma kelimesi), ev gürültüsü, cihazın hep açık kalması.
- Öneri: önce telefon aramasını 2-3 hafta kullan. İşe yararsa cihaza geç. Aynı backend cihaz için de çalışır.

### Güvenlik ve sağlık

- Bu bir hatırlatma aracı. Tek güvence olmasın. Telefonda normal alarm da kalsın.
- AI ilaç hakkında tavsiye vermez. Sadece "aldın mı?" sorar.
- İlaç adı ve saat senin girdiğin listeden gelir. AI uydurmaz.
- Eşinin onayını al. Ses kaydı tutma, sadece sonucu tut.

---

## Önerilen sıra

1. Fikir 1, Adım 0: bugün 30 dk. Kod yok.
2. Fikir 2, telefon araması: 2 akşam. Sabit süre.
3. 2 hafta kullan. Sonra karar: Telegram bot, sunucu, salon cihazı.
