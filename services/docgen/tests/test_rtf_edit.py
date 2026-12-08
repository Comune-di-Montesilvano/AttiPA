"""Modifica dell'RTF a paragrafi: RTF fittizi, byte fuori dai paragrafi toccati identici."""
import random

import pytest

from app.rtf import Edit, EditError, apply, parse

DOC = (rb'{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}{\f1 Times;}}'
       rb'\pard\qc\f0\fs24 IL DIRIGENTE\par\pard\qj Premesso che\par Visto\par}')
FIELD_DOC = rb'{\rtf1\ansi\pard Determinazione n. {\field{\*\fldinst MERGEFIELD NUM}{\fldrslt 123/2026}} del\par}'
DOC_GRANDE = (
    rb'{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0 Arial;}}{\colortbl;\red0\green0\blue0;}'
    rb'{\header \pard Intestazione ente\par}{\footer \pard Pag. {\field{\*\fldinst PAGE}{\fldrslt 1}}\par}'
    rb'\pard\qc\b IL DIRIGENTE\b0\par'
    rb'\pard\qj Premesso che con {\i deliberazione} n. {\field{\*\fldinst MERGEFIELD NUM}{\fldrslt 12}} del\par'
    rb'{\b TITOLO\par sotto}\par'
    rb'\trowd\cellx3000\cellx6000\pard\intbl Voce\cell Importo\cell\row'
    rb'\pard Visto il bilancio\par\par'
    rb'\pard{\f0\fs22 Ultimo paragrafo}\par}'
)


def texts(data):
    return [p.text for p in parse(data)]


def test_sostituisci_conserva_il_resto():
    out = apply(DOC, [Edit('sostituisci', 2, 'Visto il bilancio')])
    assert texts(out) == ['IL DIRIGENTE', 'Visto il bilancio', 'Visto']
    old = parse(DOC)[1]
    assert out[:old.start] == DOC[:old.start]
    assert out.endswith(DOC[old.end:])


def test_formato_del_primo_tratto():
    data = rb'{\rtf1\ansi\pard\qj{\f1\fs22 testo vecchio}\par}'
    out = apply(data, [Edit('sostituisci', 1, 'nuovo')])
    assert texts(out) == ['nuovo']
    assert b'\\pard\\qj{\\f1\\fs22' in out


def test_grassetto_corsivo_sottolineato():
    out = apply(DOC, [Edit('sostituisci', 3, '**A** *b* __c__')])
    assert texts(out)[2] == 'A b c'
    assert b'{\\b A}' in out and b'{\\i b}' in out and b'{\\ul c}' in out


def test_caratteri_speciali():
    s = 'à \u20ac \u201cx\u201d \u2265 {} \\ \u03b3'
    out = apply(DOC, [Edit('sostituisci', 3, s)])
    assert texts(out)[2] == s
    assert b'\\u8805?' in out and b"\\'e0" in out


def test_carattere_fuori_bmp():
    out = apply(DOC, [Edit('sostituisci', 3, 'a\U0001F600b')])
    assert texts(out)[2] == 'a\U0001F600b'


def test_a_capo_e_tabulazione():
    out = apply(DOC, [Edit('sostituisci', 3, 'riga1\nriga2\tfine')])
    assert texts(out)[2] == 'riga1\nriga2\tfine'


def test_uc0_nel_documento_non_rompe():
    data = rb'{\rtf1\ansi\uc0\pard A\par}'
    out = apply(data, [Edit('sostituisci', 1, '\u2265')])
    assert texts(out) == ['\u2265']


def test_inserisci_dopo():
    out = apply(DOC, [Edit('inserisci_dopo', 1, 'Nuovo')])
    assert texts(out) == ['IL DIRIGENTE', 'Nuovo', 'Premesso che', 'Visto']
    out = apply(DOC, [Edit('inserisci_dopo', 0, 'In testa')])
    assert texts(out) == ['In testa', 'IL DIRIGENTE', 'Premesso che', 'Visto']
    out = apply(DOC, [Edit('inserisci_dopo', 3, 'In fondo')])
    assert texts(out) == ['IL DIRIGENTE', 'Premesso che', 'Visto', 'In fondo']


def test_inserisci_dopo_in_una_cella_resta_nella_cella():
    data = rb'{\rtf1\ansi\trowd\cellx1000\cellx2000\pard\intbl A\cell B\cell\row\pard fine\par}'
    out = apply(data, [Edit('inserisci_dopo', 1, 'A2')])
    ps = parse(out)
    assert [p.text for p in ps] == ['A', 'A2', 'B', 'fine']
    assert [p.cell for p in ps] == [False, True, True, False]


def test_elimina():
    assert texts(apply(DOC, [Edit('elimina', 2)])) == ['IL DIRIGENTE', 'Visto']
    data = rb'{\rtf1\ansi\trowd\cellx1000\cellx2000\pard\intbl A\cell B\cell\row\pard fine\par}'
    ps = parse(apply(data, [Edit('elimina', 1)]))
    assert [p.text for p in ps] == ['', 'B', 'fine'] and ps[0].cell


def test_elimina_primo_paragrafo_conserva_le_tabelle():
    out = apply(DOC, [Edit('elimina', 1)])
    assert texts(out) == ['Premesso che', 'Visto']
    assert out.startswith(rb'{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}{\f1 Times;}}')


def test_campo_mantenuto():
    out = apply(FIELD_DOC, [Edit('sostituisci', 1, 'Determinazione n. \u27e61\u27e7 del 2 dicembre')])
    assert b'MERGEFIELD NUM' in out
    assert texts(out) == ['Determinazione n. \u27e61: 123/2026\u27e7 del 2 dicembre']
    out = apply(FIELD_DOC, [Edit('sostituisci', 1, 'N. \u27e61: 123/2026\u27e7')])
    assert texts(out) == ['N. \u27e61: 123/2026\u27e7']


def test_campo_tolto_rifiutato():
    with pytest.raises(EditError, match='\u27e61\u27e7'):
        apply(FIELD_DOC, [Edit('sostituisci', 1, 'Determinazione')])


def test_campo_doppio_rifiutato():
    with pytest.raises(EditError):
        apply(FIELD_DOC, [Edit('sostituisci', 1, '\u27e61\u27e7 e \u27e61\u27e7')])


def test_segnaposto_inventato_rifiutato():
    with pytest.raises(EditError, match='\u27e67\u27e7'):
        apply(FIELD_DOC, [Edit('sostituisci', 1, '\u27e61\u27e7 \u27e67\u27e7')])
    with pytest.raises(EditError):
        apply(DOC, [Edit('inserisci_dopo', 1, 'campo \u27e61\u27e7')])


def test_sola_lettura_rifiutato():
    data = rb'{\rtf1\ansi {\b TITOLO\par sotto}\par fine\par}'
    with pytest.raises(EditError, match='il paragrafo 1 non si può modificare'):
        apply(data, [Edit('sostituisci', 1, 'x')])
    with pytest.raises(EditError):
        apply(data, [Edit('elimina', 2)])


def test_numero_inesistente():
    with pytest.raises(EditError, match='paragrafo 99 inesistente: il documento ne ha 3'):
        apply(DOC, [Edit('sostituisci', 99, 'x')])
    with pytest.raises(EditError):
        apply(DOC, [Edit('elimina', 0)])


def test_sequenza():
    out = apply(DOC, [Edit('inserisci_dopo', 1, 'A'), Edit('sostituisci', 2, 'B')])
    assert texts(out) == ['IL DIRIGENTE', 'B', 'Premesso che', 'Visto']


def test_ultimo_paragrafo_senza_par():
    data = rb'{\rtf1\ansi A\par ultimo}'
    assert texts(apply(data, [Edit('sostituisci', 2, 'fine')])) == ['A', 'fine']
    assert texts(apply(data, [Edit('inserisci_dopo', 2, 'dopo')])) == ['A', 'ultimo', 'dopo']


def test_documento_grande_intestazione_intatta():
    out = apply(DOC_GRANDE, [Edit('sostituisci', 1, 'IL RESPONSABILE')])
    assert b'{\\header \\pard Intestazione ente\\par}' in out
    assert texts(out)[0] == 'IL RESPONSABILE'


def test_proprieta_byte_identici():
    rnd = random.Random(20261202)
    for _ in range(50):
        data = DOC_GRANDE
        for _ in range(rnd.randint(1, 5)):
            ps = parse(data)
            editable = [p for p in ps if p.editable]
            op = rnd.choice(['sostituisci', 'inserisci_dopo', 'elimina'])
            p = rnd.choice(editable)
            keep = ' '.join(f'\u27e6{k}\u27e7' for k in p.protected)
            text = f'testo {rnd.randint(0, 999)} è {keep}'.strip() if op == 'sostituisci' else f'nuovo {rnd.randint(0, 9)}'
            out = apply(data, [Edit(op, p.n, text)])
            after = parse(out)
            lo = p.start if op != 'inserisci_dopo' else min(p.end, p.start)
            assert out[:lo] == data[:lo]
            assert out.endswith(data[p.end:])
            expected = len(ps) + (1 if op == 'inserisci_dopo' else -1 if op == 'elimina' and not p.cell else 0)
            assert len(after) == expected
            data = out


# LibreOffice chiude ogni paragrafo dentro un gruppo di sola formattazione: {\hich\af5\loch\f5\b0\par}
LO_DOC = (rb'{\rtf1\ansi{\fonttbl{\f5 Arial;}}{\header \pard Intestazione\par}'
          rb'\pard\plain \qc{\f5\b IL DIRIGENTE}' b'\n'
          rb'{\hich\af5\loch\f5\b0\par}\pard\plain \qj{\f5\b0 Premesso che}' b'\n'
          rb'{\hich\af5\loch\f5\b0\par}\trowd\cellx3000\pard\plain \intbl{\f5\b0 Capitolo}\cell\row'
          rb'\pard\plain {\f5 fine}' b'\n' rb'{\loch\f5\par}}')


def test_libreoffice_fine_paragrafo_in_un_gruppo():
    ps = parse(LO_DOC)
    assert [p.text for p in ps] == ['IL DIRIGENTE', 'Premesso che', 'Capitolo', 'fine']
    assert [p.editable for p in ps] == [True, True, True, True]
    assert LO_DOC[ps[0].start:ps[0].end].endswith(rb'\b0\par}')


def test_libreoffice_modifiche():
    p = parse(LO_DOC)[1]
    out = apply(LO_DOC, [Edit('sostituisci', 2, 'Visto il bilancio')])
    assert texts(out) == ['IL DIRIGENTE', 'Visto il bilancio', 'Capitolo', 'fine']
    assert out[:p.start] == LO_DOC[:p.start] and out.endswith(LO_DOC[p.end:])
    assert texts(apply(LO_DOC, [Edit('inserisci_dopo', 1, 'Nuovo')])) == ['IL DIRIGENTE', 'Nuovo', 'Premesso che', 'Capitolo', 'fine']
    assert texts(apply(LO_DOC, [Edit('elimina', 2)])) == ['IL DIRIGENTE', 'Capitolo', 'fine']
    assert texts(apply(LO_DOC, [Edit('sostituisci', 4, 'ultimo')])) == ['IL DIRIGENTE', 'Premesso che', 'Capitolo', 'ultimo']
    assert rb'{\header \pard Intestazione\par}' in apply(LO_DOC, [Edit('elimina', 1)])


# Word scrive testo e \par nello stesso gruppo: {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid123 Testo\par }
WORD_DOC = (rb'{\rtf1\ansi{\fonttbl{\f0 Arial;}}'
            rb'\pard\plain {\rtlch\fcs1 \af0 \ltrch\fcs0 \b\insrsid123 Primo\par }'
            rb'\pard\plain {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid123 Secondo\par }'
            rb'\pard\plain Terzo\par }')


def test_word_testo_e_par_nello_stesso_gruppo():
    ps = parse(WORD_DOC)
    assert [p.text for p in ps] == ['Primo', 'Secondo', 'Terzo']
    assert [p.editable for p in ps] == [True, True, True]


def test_word_modifiche():
    out = apply(WORD_DOC, [Edit('sostituisci', 1, 'Uno')])
    assert texts(out) == ['Uno', 'Secondo', 'Terzo'] and rb'\b' in out[:out.index(b'Uno')]
    assert texts(apply(WORD_DOC, [Edit('sostituisci', 2, 'Due')])) == ['Primo', 'Due', 'Terzo']
    assert texts(apply(WORD_DOC, [Edit('elimina', 1)])) == ['Secondo', 'Terzo']
    assert texts(apply(WORD_DOC, [Edit('inserisci_dopo', 1, 'Nuovo')])) == ['Primo', 'Nuovo', 'Secondo', 'Terzo']


def test_word_gruppo_su_piu_paragrafi_resta_in_sola_lettura():
    doc = rb'{\rtf1\ansi \pard A\par {\b TITOLO\par sottotitolo\par }\pard B\par }'
    assert [p.editable for p in parse(doc)] == [True, False, True, True]
    out = apply(doc, [Edit('sostituisci', 3, 'sotto')])
    assert texts(out) == ['A', 'TITOLO', 'sotto', 'B']
    assert texts(apply(doc, [Edit('elimina', 3)])) == ['A', 'TITOLO', 'B']


def test_sostituisci_conserva_note_e_segnalibri():
    doc = (rb'{\rtf1\ansi \pard {\*\bkmkstart x}Corpo con nota{\footnote \pard Nota\par} e segue'
           rb'{\*\bkmkend x}\par \pard Altro\par }')
    with pytest.raises(EditError):
        apply(doc, [Edit('sostituisci', 1, 'Nuovo corpo')])
    out = apply(doc, [Edit('sostituisci', 1, 'Nuovo corpo⟦1⟧')])
    assert texts(out) == ['Nuovo corpo⟦1: nota: Nota⟧', 'Altro']
    for g in (rb'{\*\bkmkstart x}', rb'{\footnote \pard Nota\par}', rb'{\*\bkmkend x}'):
        assert g in out


def test_richiamo_di_nota_resta_dove_lo_mette_il_testo():
    doc = rb'{\rtf1\ansi \pard Testo{\super\chftn}{\footnote\pard\plain{\super\chftn} Nota.\par} e segue\par}'
    out = apply(doc, [Edit('sostituisci', 1, 'Prima⟦1⟧ poi il resto')])
    assert rb'Prima{\super\chftn}{\footnote' in out
    assert out.index(b'Nota.') < out.index(b' poi il resto')


def test_asterischi_e_trattini_bassi_nel_testo_normale():
    out = apply(DOC, [Edit('sostituisci', 3, '5 * 3 * 2 e nome_file_prova, a __ b __ c')])
    assert texts(out)[2] == '5 * 3 * 2 e nome_file_prova, a __ b __ c'
    assert rb'\i ' not in out and rb'\ul ' not in out


def test_nonesttables_non_e_un_paragrafo():
    doc = rb'{\rtf1\ansi \pard A\par {\nonesttables\par}\pard B\par }'
    assert texts(doc) == ['A', 'B']
    assert rb'{\nonesttables\par}' in apply(doc, [Edit('sostituisci', 2, 'C')])


def test_inserisci_dopo_non_attacca_par_al_testo_seguente():
    doc = rb'{\rtf1\ansi \pard {\f0 A}{\loch\f0\par}B testo\par \pard {\f0 C}{\loch\f0\par}1. Premessa\par }'
    assert texts(apply(doc, [Edit('inserisci_dopo', 1, 'NUOVO')])) == ['A', 'NUOVO', 'B testo', 'C', '1. Premessa']
    assert texts(apply(doc, [Edit('inserisci_dopo', 3, 'X')])) == ['A', 'B testo', 'C', 'X', '1. Premessa']
