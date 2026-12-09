import { definitions } from '../../../src/stanza-definitions/webrtc-signaling';
import { createClient, JXT } from 'stanza';

const stanza = createClient({});
stanza.stanzas.define(definitions);

describe('upgradeMediaPresenceDefinition', () => {
  it('should convert object to xml', () => {
    const mediaPresence = {
      type: 'upgradeMedia' as any,
      to: 'tojid@conference.com',
      id: globalThis.crypto.randomUUID(),
      from: 'fromjid@conference.com',
      media: {
        conversationId: 'myconversationid',
        sourceCommunicationId: 'mysourcecommid',
        audio: true
      }
    };

    const converted = stanza.stanzas.export('presence', mediaPresence);
    const expected = `<presence xmlns="jabber:client" type="upgradeMedia" to="${mediaPresence.to}" id="${mediaPresence.id}" from="${mediaPresence.from}"><x xmlns="orgspan:mediastream" conversationId="${mediaPresence.media.conversationId}" sourceCommunicationId="${mediaPresence.media.sourceCommunicationId}"><mediastream audio="true"/></x></presence>`;
    expect(converted!.toString()).toEqual(expected);
  });
});

describe('jingleRecordingConsentDefinition', () => {
  const jingleIq = (child: string) => `<iq xmlns="jabber:client" type="set" to="to@example.com" id="someid"><jingle xmlns="urn:xmpp:jingle:1" action="session-accept" sid="sid1">${child}</jingle></iq>`;
  it('should serialize recordingConsent as an x child of jingle', () => {
    const converted = stanza.stanzas.export('iq', {
      type: 'set',
      to: 'to@example.com',
      id: 'someid',
      jingle: { action: 'session-accept', sid: 'sid1', mediaConsent: { recordingConsent: 'consented' } }
    } as any);
    expect(converted!.toString()).toEqual(jingleIq('<x xmlns="orgspan:mediastream" recordingConsent="consented"/>'));
  });
  it('should not add an x child when mediaConsent is not set', () => {
    const converted = stanza.stanzas.export('iq', {
      type: 'set',
      to: 'to@example.com',
      id: 'someid',
      jingle: { action: 'session-accept', sid: 'sid1' }
    } as any);
    expect(converted!.toString()).toEqual('<iq xmlns="jabber:client" type="set" to="to@example.com" id="someid"><jingle xmlns="urn:xmpp:jingle:1" action="session-accept" sid="sid1"/></iq>');
  });
  it('should parse the x child of jingle', () => {
    const parsed: any = stanza.stanzas.import(JXT.parse(jingleIq('<x xmlns="orgspan:mediastream" recordingConsent="declined"/>')));
    expect(parsed.jingle.mediaConsent.recordingConsent).toEqual('declined');
  });
});
