import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import { MqttConnectionState, MqttMessage } from '../../models/mqtt.models';
import { MqttService } from '../../mqtt.service';
import { MqttDemoComponent } from './mqtt-demo.component';

describe('MqttDemoComponent', () => {
  let fixture: ComponentFixture<MqttDemoComponent>;
  let mqttService: jasmine.SpyObj<MqttService>;
  let connectionState$: Subject<MqttConnectionState>;
  let topicMessages$: Subject<MqttMessage>;

  beforeEach(async () => {
    connectionState$ = new Subject<MqttConnectionState>();
    topicMessages$ = new Subject<MqttMessage>();
    mqttService = jasmine.createSpyObj<MqttService>('MqttService', ['connect', 'disconnect', 'subscribe', 'publish'], {
      connectionState$: connectionState$.asObservable()
    });
    mqttService.subscribe.and.returnValue(topicMessages$.asObservable());

    await TestBed.configureTestingModule({
      imports: [MqttDemoComponent],
      providers: [
        { provide: MqttService, useValue: mqttService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(MqttDemoComponent);
    fixture.detectChanges();
  });

  it('should subscribe and append received messages to the log', () => {
    fixture.componentInstance.subscribeTopic = 'demo/topic';
    fixture.componentInstance.subscribe();

    topicMessages$.next({
      topic: 'demo/topic',
      payload: { ok: true },
      timestamp: '2026-05-26T00:00:00.000Z'
    });

    expect(mqttService.subscribe).toHaveBeenCalledWith('demo/topic');
    expect(fixture.componentInstance.eventLog.length).toBe(1);
  });

  it('should publish parsed JSON payload', () => {
    fixture.componentInstance.publishTopic = 'demo/topic';
    fixture.componentInstance.publishPayload = '{ "count": 1 }';

    fixture.componentInstance.publish();

    expect(mqttService.publish).toHaveBeenCalledWith('demo/topic', { count: 1 });
  });

  it('should update the connection state badge', () => {
    connectionState$.next(MqttConnectionState.CONNECTED);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="connection-state"]').textContent)
      .toContain(MqttConnectionState.CONNECTED);
  });
});

