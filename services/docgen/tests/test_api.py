from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

RTF = (rb'{\rtf1\ansi\deff0 {\fonttbl {\f0 Liberation Serif;}} \f0 '
       rb'Determina di prova: importo 1.234,56 \u8364? \par}')


def test_health():
    assert client.get('/health').json() == {'status': 'ok'}


def test_rtf_in_pdf():
    r = client.post('/convert?target=pdf', files={'file': ('atto.rtf', RTF, 'application/rtf')})
    assert r.status_code == 200, r.text
    assert r.headers['content-type'] == 'application/pdf'
    assert r.content.startswith(b'%PDF')


def test_formati_non_ammessi():
    assert client.post('/convert?target=exe', files={'file': ('atto.rtf', RTF)}).status_code == 400
    assert client.post('/convert?target=pdf', files={'file': ('atto.sh', b'x')}).status_code == 400
    assert client.post('/convert?target=rtf', files={'file': ('atto.rtf', RTF)}).status_code == 400


# \u2500\u2500 RTF a paragrafi \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
import base64  # noqa: E402
import json  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402

from app.rtf import parse  # noqa: E402

DOC = rb'{\rtf1\ansi\pard Det. n. {\field{\*\fldinst MERGEFIELD NUM}{\fldrslt 12}} del\par\pard Premesso\par}'


def post_rtf(path, data=DOC, name='modello.rtf', **form):
    return client.post(path, files={'file': (name, data, 'application/rtf')}, data=form)


def test_rtf_paragrafi():
    r = post_rtf('/rtf/paragrafi')
    assert r.status_code == 200, r.text
    assert r.json() == {'paragrafi': [
        {'n': 1, 'testo': 'Det. n. \u27e61: 12\u27e7 del', 'modificabile': True},
        {'n': 2, 'testo': 'Premesso', 'modificabile': True},
    ]}
    assert post_rtf('/rtf/paragrafi', b'%PDF-1.4').status_code == 422
    assert post_rtf('/rtf/paragrafi', DOC, 'modello.docx').status_code == 400


def test_rtf_applica():
    mods = [{'op': 'sostituisci', 'n': 2, 'testo': 'Visto'}, {'op': 'inserisci_dopo', 'n': 2, 'testo': 'Ritenuto'}]
    r = post_rtf('/rtf/applica', modifiche=json.dumps(mods))
    assert r.status_code == 200, r.text
    out = base64.b64decode(r.json()['rtf'])
    assert [p.text for p in parse(out)] == ['Det. n. \u27e61: 12\u27e7 del', 'Visto', 'Ritenuto']
    assert [p['testo'] for p in r.json()['paragrafi']] == ['Det. n. \u27e61: 12\u27e7 del', 'Visto', 'Ritenuto']


def test_rtf_applica_errori():
    r = post_rtf('/rtf/applica', modifiche=json.dumps([{'op': 'sostituisci', 'n': 1, 'testo': 'Det.'}]))
    assert r.status_code == 422 and '\u27e61\u27e7' in r.json()['detail']
    assert post_rtf('/rtf/applica', modifiche='non json').status_code == 400
    assert post_rtf('/rtf/applica', modifiche=json.dumps([{'op': 'sostituisci', 'n': 'x'}])).status_code == 400
    assert post_rtf('/rtf/applica', modifiche=json.dumps([{'op': 'formatta', 'n': 1}])).status_code == 400
    many = [{'op': 'inserisci_dopo', 'n': 0, 'testo': 'x'}] * 501
    assert post_rtf('/rtf/applica', modifiche=json.dumps(many)).status_code == 400


def test_rtf_da_markdown():
    r = client.post('/rtf/da-markdown', json={'markdown': '# Titolo\n\nTesto **forte** \u2265 \u20ac'})
    assert r.status_code == 200, r.text
    assert r.headers['content-type'] == 'application/rtf'
    assert r.content.startswith(b'{\\rtf1')
    assert [p.text for p in parse(r.content) if p.text] == ['Titolo', 'Testo forte \u2265 \u20ac']
    assert client.post('/rtf/da-markdown', json={'markdown': 'x' * (2 * 1024 * 1024 + 1)}).status_code == 422


def test_docx_in_rtf():
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(['pandoc', '--from', 'gfm', '--to', 'docx', '-o', d + '/a.docx'], input=b'Primo\n\nSecondo\n',
                       check=True)
        docx = open(d + '/a.docx', 'rb').read()
    r = client.post('/convert?target=rtf', files={'file': ('a.docx', docx)})
    assert r.status_code == 200, r.text
    assert r.headers['content-type'] == 'application/rtf'
    ps = [p for p in parse(r.content) if p.text]
    assert [p.text for p in ps] == ['Primo', 'Secondo'] and all(p.editable for p in ps)
