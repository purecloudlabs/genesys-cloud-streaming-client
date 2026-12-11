import { StanzaMediaSession } from '../../src/types/stanza-media-session';
import { JingleAction, JINGLE_INFO_ACTIVE } from 'stanza/Constants';
import { EventEmitter } from 'events';
import { ICESession } from 'stanza/jingle';
import { createClient } from 'stanza';
import { definitions } from '../../src/stanza-definitions/webrtc-signaling';
import { RecordingConsent } from '../../src/types/interfaces';

class FakePeerConnection extends EventTarget {
  iceConnectionState = 'new';
  addTrack = jest.fn();
  getSenders = jest.fn();
  getTransceivers = jest.fn();
  close = jest.fn();
  createDataChannel = () => ({
    addEventListener: jest.fn()
  });
}

class FakeParent extends EventEmitter {
  createPeerConnection () {
    return new FakePeerConnection();
  };
  signal = jest.fn();
  forgetSession = jest.fn();
}

describe('StanzaMediaSession', () => {
  describe('constructor', () => {
    it('should not setupStatsGatherer', () => {
      const parent = new FakeParent();

      const session = new StanzaMediaSession({
        options: { parent } as any,
        optOutOfWebrtcStatsTelemetry: true,
        sessionType: 'softphone',
        allowIPv6: false,
        logger: console
      } as any);

      expect(session['statsGatherer']).toBeFalsy();
    });
  });

  describe('send', () => {
    function createSession () {
      const parent = new FakeParent();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        sessionType: 'softphone',
        logger: console,
        allowIPv6: false
      } as any);
      return { parent, session };
    }
    it.each<RecordingConsent>(['consented', 'declined', 'notCollected', 'recordingNotAllowed'])('should add mediaConsent "%s" to session-accept when set', (consent) => {
      const { parent, session } = createSession();
      session.recordingConsent = consent;
      session.send(JingleAction.SessionAccept, { contents: [] });
      expect(parent.signal).toHaveBeenCalledWith(session, expect.objectContaining({
        jingle: expect.objectContaining({
          action: 'session-accept',
          contents: [],
          mediaConsent: { recordingConsent: consent }
        })
      }));
    });
    it('should not add mediaConsent to session-accept when not set', () => {
      const { parent, session } = createSession();
      session.send(JingleAction.SessionAccept, { contents: [] });
      expect(parent.signal.mock.calls[0][1].jingle).toEqual({ action: 'session-accept', sid: session.sid, contents: [] });
    });
    it('should serialize recordingConsent as an x child of the session-accept jingle element', () => {
      const stanza = createClient({});
      stanza.stanzas.define(definitions);
      const { parent, session } = createSession();
      session.recordingConsent = 'consented';
      session.send(JingleAction.SessionAccept, { contents: [] });
      const xml = stanza.stanzas.export('iq', parent.signal.mock.calls[0][1])!.toString();
      expect(xml).toContain(`<jingle xmlns="urn:xmpp:jingle:1" sid="${session.sid}" action="session-accept"><x xmlns="orgspan:mediastream" recordingConsent="consented"/></jingle>`);
    });
    it('should not add mediaConsent to other actions', () => {
      const { parent, session } = createSession();
      session.recordingConsent = 'consented';
      session.send(JingleAction.SessionInfo, { info: { infoType: JINGLE_INFO_ACTIVE } });
      expect(parent.signal.mock.calls[0][1].jingle).not.toHaveProperty('mediaConsent');
    });
  });

 describe('end', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('should end the session and call pc.close()', () => {
      jest.useFakeTimers();
      const parent = new FakeParent();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        sessionType: 'collaborateVideo',
        logger: console,
        allowIPv6: false
      } as any);
      const reason = {
        "reason": {
          "condition": "success"
        }
      };
      (session.pc.connectionState as any)  = 'connecting';
      const spy = jest.spyOn(session, 'send').mockImplementation();
      session.end('success');
      expect(spy).toHaveBeenCalledWith('session-terminate', reason);
      expect(setTimeout).toHaveBeenCalledTimes(1);

      expect(session.pc.close).not.toHaveBeenCalled();
      jest.runAllTimers();
      expect(session.pc.close).toHaveBeenCalled();
    });
  });

  describe('onIceStateChange', () => {
    it('should send session-info active stanza on connected', () => {
      const parent = new FakeParent();

      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);
      (session.pc as any).iceConnectionState = 'connected';
      const spy = jest.spyOn(session, 'send').mockImplementation();
      session.onIceStateChange();

      expect(spy).toHaveBeenCalledWith(JingleAction.SessionInfo, { info: { infoType: JINGLE_INFO_ACTIVE } });
    });

    it('should call setupDataChannel when connected', () => {
      const parent = new FakeParent();

      const session = new StanzaMediaSession({
        options: { parent } as any,
        sessionType: 'softphone',
        logger: console,
        allowIPv6: false
      } as any);

      const spy = jest.spyOn(session, '_setupDataChannel');

      (session.pc as any).iceConnectionState = 'connecting';
      session.onIceStateChange();

      expect(spy).not.toHaveBeenCalled();

      (session.pc as any).iceConnectionState = 'connected';
      session.onIceStateChange();

      expect(spy).toHaveBeenCalled();
    });

    it('should not send session-info active if not connected', () => {
      const parent = new FakeParent();

      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);
      const spy = jest.spyOn(session, 'send').mockImplementation();
      session.onIceStateChange();

      expect(spy).not.toHaveBeenCalled();
    });

    it('should log ICE connection failed along with the number of candidates exchanged', () => {
      const parent = new FakeParent();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);

      session['iceCandidatesDiscovered'] = 3;
      session['iceCandidatesReceivedFromPeer'] = 5;
      const spy = session['_log'] = jest.fn();
      session['pc'] = { iceConnectionState: 'failed' } as any;

      session.onIceStateChange();

      expect(spy).toHaveBeenCalledWith('info', 'ICE connection failed', expect.objectContaining({
        candidatesDiscovered: 3,
        candidatesReceivedFromPeer: 5
      }));
    });

    it('should set interruption start', () => {
      const parent = new FakeParent();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);

      const spy = session['_log'] = jest.fn();
      session['pc'] = {
        iceConnectionState: 'disconnected',
        signalingState: 'stable'
      } as any;

      expect(session['interruptionStart']).toBeFalsy();

      session.onIceStateChange();

      expect(session['interruptionStart']).toBeTruthy();
    });
  });

  describe('onConnectionStateChange', () => {
    it('should log an interruption recovery message', () => {
      const parent = new FakeParent();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);

      session['interruptionStart'] = new Date();

      const spy = session['_log'] = jest.fn();
      session['pc'] = {
        connectionState: 'connected',
      } as any;

      session.onConnectionStateChange();
      expect(spy).toHaveBeenCalledWith('info', expect.stringContaining('Connection was interrupted but was successfully reco'), expect.anything());
    });

    it('should log an interruption failure message and end the session', () => {
      const parent = new FakeParent();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);

      session['interruptionStart'] = new Date();

      const logSpy = session['_log'] = jest.fn();
      const endSpy = session.end = jest.fn();
      session['pc'] = {
        connectionState: 'failed',
      } as any;

      session.onConnectionStateChange();
      expect(logSpy).toHaveBeenCalledWith('info', expect.stringContaining('Connection was interrupted and failed to recover'), expect.anything());
      expect(endSpy).toHaveBeenCalled();
    });
  });

  describe('onIceCandidate', () => {
    const ipv6Candidate = 'a=candidate:4089960842 1 udp 2122197247 2603:900a:160a:aa00:540:b412:2a2d:1f5b 53622 typ host generation 0';
    const ipv4Candidate = 'a=candidate:2999745851 1 udp 2122129151 192.168.56.1 53623 typ host generation 0';
    const tcpCandidate = 'a=candidate:993906868 1 tcp 1518280447 172.24.144.1 9 typ host tcptype active generation 0 ufrag gDcL network-id 1';

    it('should not call super with ipv6 candidate if !allowIPv6', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent, allowIPv6: false } as any,
        sessionType: 'softphone',
        logger: console,
        allowIPv6: false
      } as any);

      const event = {
        candidate: { candidate: ipv6Candidate }
      };
      session.onIceCandidate(event as any);
      expect(spy).not.toHaveBeenCalled();
    });

    it('should not call super with tcp candidate if !allowTCP', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowTCP: false
      } as any);

      const event = {
        candidate: { candidate: tcpCandidate, protocol: "tcp" }
      };
      const result = session.onIceCandidate(event as any);
      expect(result).toBeUndefined();
      expect(spy).not.toHaveBeenCalled();
    });

    it('should call super with ipv4 candidate if !allowIPv6', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent, allowIPv6: false } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: false
      } as any);

      const event = {
        candidate: { candidate: ipv4Candidate }
      };
      session.onIceCandidate(event as any);
      expect(spy).toHaveBeenCalledWith(event);
    });

    it('should call super with ipv4 candidate if allowIPv6', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent, allowIPv6: true } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: true
      } as any);

      const event = {
        candidate: { candidate: ipv4Candidate }
      };
      session.onIceCandidate(event as any);
      expect(spy).toHaveBeenCalledWith(event);
    });

    it('should call super with ipv6 candidate if allowIPv6', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        sessionType: 'softphone',
        logger: console,
        allowIPv6: true
      } as any);

      const event = {
        candidate: { candidate: ipv4Candidate }
      };
      session.onIceCandidate(event as any);
      expect(spy).toHaveBeenCalledWith(event);
    });

    it('should call super with TCP candidate if allowTCP', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowTCP: true
      } as any);

      const event = {
        candidate: { candidate: tcpCandidate, protocol: "tcp" }
      };
      session.onIceCandidate(event as any);
      expect(spy).toHaveBeenCalledWith(event);
    });

    it('should call super with UDP candidate if allowTCP BUT protocol does not equal TCP', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowTCP: true
      } as any);

      const event = {
        candidate: { candidate: ipv4Candidate, protocol: "udp"}
      };
      session.onIceCandidate(event as any);
      expect(spy).toHaveBeenCalledWith(event);
    })

    it('should call super if no canidate', () => {
      const parent = new FakeParent();
      // @ts-ignore
      const spy = jest.spyOn(ICESession.prototype, 'onIceCandidate').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: true
      } as any);

      const event = {
        candidate: null
      };
      session.onIceCandidate(event as any);
      expect(spy).toHaveBeenCalledWith(event);
    });
  });

  describe('onIceEndOfCandidates', () => {
    it('should emit event', () => {
      const parent = new FakeParent();
      jest.spyOn(ICESession.prototype as any, 'onIceEndOfCandidates').mockImplementation();
      const session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: true
      } as any);

      const spy = jest.spyOn(session, 'emit');
      session.onIceEndOfCandidates();
      expect(spy).toHaveBeenCalledWith('endOfCandidates');
    });
  });

  describe('addTrack', () => {
    let session: StanzaMediaSession;

    beforeEach(() => {
      const parent = new FakeParent();
      session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: true
      } as any);
    });

    it('should call replace track if there is a transceiver with an empty sender', async () => {
      const spy = jest.fn();
      const sender = {
        track: null,
        replaceTrack: spy
      };

      (session.pc.getSenders as jest.Mock).mockReturnValue([sender]);

      (session.pc.getTransceivers as jest.Mock).mockReturnValue([
        {
          sender,
          receiver: {
            track: {
              kind: 'video'
            }
          }
        }
      ]);

      const track = {
        id: 'lsdkfj',
        kind: 'video'
      };

      await session.addTrack(track as any);

      expect(spy).toHaveBeenCalled();
      expect(session.pc.getTransceivers).toHaveBeenCalled();
      expect(session.pc.addTrack).not.toHaveBeenCalled();
    });

    it('should call addTrack on the peerConnection', async () => {
      const spy = jest.fn();
      const sender = {
        track: null,
        replaceTrack: spy
      };

      (session.pc.getSenders as jest.Mock).mockReturnValue([sender]);

      (session.pc.getTransceivers as jest.Mock).mockReturnValue([
        {
          sender,
          receiver: {
            track: {
              kind: 'video'
            }
          }
        }
      ]);

      const track = {
        id: 'lsdkfj',
        kind: 'audio'
      };

      await session.addTrack(track as any);

      expect(spy).not.toHaveBeenCalled();
      expect(session.pc.getTransceivers).toHaveBeenCalled();
      expect(session.pc.addTrack).toHaveBeenCalled();
    });

    it('should call addTrack on the peerConnection no track on sender', async () => {
      const spy = jest.fn();
      const sender = {
        track: null,
        replaceTrack: spy
      };

      (session.pc.getSenders as jest.Mock).mockReturnValue([sender]);

      (session.pc.getTransceivers as jest.Mock).mockReturnValue([
        {
          sender,
          receiver: {
            track: null
          }
        }
      ]);

      const track = {
        id: 'lsdkfj',
        kind: 'video'
      };

      await session.addTrack(track as any);

      expect(spy).not.toHaveBeenCalled();
      expect(session.pc.getTransceivers).toHaveBeenCalled();
      expect(session.pc.addTrack).toHaveBeenCalled();
    });
  });

  describe('_log', () => {
    let session: StanzaMediaSession;
    let infoSpy: jest.Mock;
    let errorSpy: jest.Mock;

    beforeEach(() => {
      infoSpy = jest.fn();
      errorSpy = jest.fn();

      const parent = new FakeParent();
      session = new StanzaMediaSession({
        options: { parent } as any,
        logger: {
          info: infoSpy,
          error: errorSpy
        },
        sessionType: 'softphone',
        allowIPv6: true
      } as any);
    });

    it('should proxy to logger', () => {
      session['_log']('info', 'should work');
      expect(infoSpy).toHaveBeenCalled();

      session['_log']('error', 'should work error');
      expect(errorSpy).toHaveBeenCalled();
    });

    it('should not log if overridden', () => {
      session['_log']('error', 'Discovered new ICE candidate');
      expect(errorSpy).not.toHaveBeenCalled();
    });
  });

  describe('_setupDataChannel', () => {
    let session: StanzaMediaSession;

    beforeEach(() => {
      const parent = new FakeParent();
      session = new StanzaMediaSession({
        options: { parent } as any,
        logger: console,
        sessionType: 'softphone',
        allowIPv6: true
      } as any);
    });

    it('should do nothing if datachannel already exists', () => {
      const spy = session.pc.createDataChannel = jest.fn();
      session.dataChannel = {} as any;

      session._setupDataChannel();

      expect(spy).not.toHaveBeenCalled();
    });

    it('should do nothing if sdp didnt include data channel', () => {
      const spy = session.pc.createDataChannel = jest.fn();
      (session.pc as any).localDescription = { sdp: 'my sdp' };

      session._setupDataChannel();

      expect(spy).not.toHaveBeenCalled();
    });

    it('should add event listeners', () => {
      const spy = jest.fn();
      session.pc.createDataChannel = () => ({ addEventListener: spy }) as any;
      (session.pc as any).localDescription = { sdp: 'm=application webrtc-datachannel' };

      session._setupDataChannel();

      expect(spy).toHaveBeenCalled();
      expect(session.dataChannel!.addEventListener).toHaveBeenCalledWith('open', expect.anything());
      expect(session.dataChannel!.addEventListener).toHaveBeenCalledWith('message', expect.anything());
      expect(session.dataChannel!.addEventListener).toHaveBeenCalledWith('close', expect.anything());
      expect(session.dataChannel!.addEventListener).toHaveBeenCalledWith('error', expect.anything());
    });

    describe('dataChannel event listeners', () => {
      beforeEach(() => {
        session.pc.createDataChannel = () => new EventTarget() as any;
        (session.pc as any).localDescription = { sdp: 'm=application webrtc-datachannel' };

        session._setupDataChannel();
      });

      it('open', () => {
        const spy = jest.spyOn(session as any, '_log');

        const event = new Event('open');
        session.dataChannel!.dispatchEvent(event);

        expect(spy).toHaveBeenCalledWith('info', 'data channel opened');
      });

      it('close', () => {
        const spy = jest.spyOn(session as any, '_log');

        const event = new Event('close');
        session.dataChannel!.dispatchEvent(event);

        expect(spy).toHaveBeenCalledWith('info', 'closing data channel');
      });

      it('error', () => {
        const spy = jest.spyOn(session as any, '_log');

        const event = new Event('error');
        session.dataChannel!.dispatchEvent(event);

        expect(spy).toHaveBeenCalledWith('error', 'Error occurred with the data channel', event);
      });

      it('message', () => {
        const spy = jest.spyOn(session as any, '_handleDataChannelMessage');
        session.dataChannel = undefined;
        session._setupDataChannel();

        const event = new MessageEvent('message', { data: '{"test": "data"}' });
        session.dataChannel!.dispatchEvent(event);

        expect(spy).toHaveBeenCalledWith(event);
      });
    });

    describe('_handleDataChannelMessage', () => {
      it('should emit dataChannelMessage', () => {
        const parent = new FakeParent();
        const session = new StanzaMediaSession({
          options: { parent } as any,
          logger: console,
          sessionType: 'softphone',
          allowIPv6: true
        } as any);

        const data = {
          jsonrpc: 'version2',
          method: 'message.notifiy',
          params: { speakers: [] }
        }

        session.on('dataChannelMessage', (msg) => {
          expect(msg).toEqual(data);
        });

        const logSpy = jest.spyOn(session as any, '_log');

        const event = new MessageEvent('message', { data: JSON.stringify(data) });
        session._handleDataChannelMessage(event);

        expect(logSpy).not.toHaveBeenCalledWith('error', expect.anything(), expect.anything());
        expect.assertions(2);
      });

      it('should not throw with extraneous NUL around the data', () => {
        // This may be a backend bug, but it can shown up when we recover from a disconnect.
        const NUL = '\u0000';

        const parent = new FakeParent();
        const session = new StanzaMediaSession({
          options: { parent } as any,
          logger: console,
          sessionType: 'softphone',
          allowIPv6: true
        } as any);

        const data = {
          jsonrpc: 'version2',
          method: 'message.notifiy',
          params: { speakers: [] }
        }

        const logSpy = jest.spyOn(session as any, '_log');

        const event = new MessageEvent('message', { data: JSON.stringify(data) + NUL });
        session._handleDataChannelMessage(event);

        expect(logSpy).not.toHaveBeenCalledWith('error', expect.anything(), expect.anything());
      });

      it('should handle json parse error', () => {
        const parent = new FakeParent();
        const session = new StanzaMediaSession({
          options: { parent } as any,
          logger: console,
          sessionType: 'softphone',
          allowIPv6: true
        } as any);

        const logSpy = jest.spyOn(session as any, '_log');

        const event = new MessageEvent('message', { data: '{sldkfj,}' });
        session._handleDataChannelMessage(event);

        expect(logSpy).toHaveBeenCalledWith('error', expect.anything(), expect.anything());
      });
    });
  });
});
