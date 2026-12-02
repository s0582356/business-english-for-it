// KI-Kennzeichnung und Lizenzhinweise fuer die englischen Audioaufnahmen. Der Wortlaut folgt
// den lokalen Primaerbelegen (M2_BELEGE) und ist ein Entwurf: Vor einer Veroeffentlichung muss er
// zusammen mit den offenen Rechtefragen final bestaetigt werden (keine Rechtsberatung).
export const AUDIO_ATTRIBUTION = Object.freeze({
  summary: 'KI-erzeugte Stimmen & Lizenzhinweise',
  paragraphs: Object.freeze([
    'Diese öffentliche App liefert keine Audiodateien aus. Optional privat importierte englische Audiodateien sind künstlich erzeugte, synthetische Sprache und keine Originalaufnahmen der gesprochenen Sätze durch die genannten Personen.',
    'Erzeugt wurden sie lokal mit Phonon 31M (Gradium; Modell, Tokenizer und Stimmen unter Apache-2.0) und Pocket TTS (Kyutai; Software unter MIT, Modell „without voice cloning“ unter CC BY 4.0, https://creativecommons.org/licenses/by/4.0/). Juniper, Imogen und Bryony sind Phonon-Katalogstimmen; Stuart Bell stammt aus der Voice-Zero-Auswahl des Kyutai-Stimmen-Repositories (CC0). Im Projekt wurde keine Stimme einer Person neu geklont.',
  ]),
})
