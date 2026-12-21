import { CommonModule } from '@angular/common';
import { Component, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { MqttConnectionState, MqttMessage } from '../../models/mqtt.models';
import { MqttService } from '../../mqtt.service';

interface MqttDemoLogEntry {
  topic: string;
  payload: unknown;
  timestamp: string;
}

// @intent Demonstrate MQTT connect, subscribe, and publish workflows.
@Component({
  selector: 'tm-mqtt-demo',
  standalone: true,
  imports: [CommonModule, FormsModule, ModuleListLinkComponent],
  templateUrl: './mqtt-demo.component.html',
  styleUrl: './mqtt-demo.component.scss'
})
export class MqttDemoComponent implements OnDestroy {
  readonly ConnectionState = MqttConnectionState;
  connectionState = MqttConnectionState.DISCONNECTED;
  subscribeTopic = 'demo/topic';
  publishTopic = 'demo/topic';
  publishPayload = '{ "message": "Hello from web-angular" }';
  eventLog: MqttDemoLogEntry[] = [];
  parseError = '';
  private readonly subscriptions: Subscription[] = [];

  constructor(private readonly mqttService: MqttService) {
    this.subscriptions.push(
      this.mqttService.connectionState$.subscribe((state) => {
        this.connectionState = state;
      })
    );
  }

  connect(): void {
    this.mqttService.connect();
  }

  disconnect(): void {
    this.mqttService.disconnect();
  }

  // @intent Subscribe to a topic and record recent demo messages.
  subscribe(): void {
    const topic = this.subscribeTopic.trim();
    if (!topic) {
      return;
    }

    const subscription = this.mqttService.subscribe(topic).subscribe((message: MqttMessage) => {
      this.addLogEntry({
        topic: message.topic,
        payload: message.payload,
        timestamp: message.timestamp
      });
    });

    this.subscriptions.push(subscription);
  }

  // @intent Publish JSON payloads while keeping invalid JSON visible in UI.
  publish(): void {
    this.parseError = '';
    try {
      this.mqttService.publish(this.publishTopic.trim(), JSON.parse(this.publishPayload));
    } catch (error) {
      this.parseError = error instanceof Error ? error.message : 'Invalid JSON payload';
    }
  }

  unsubscribeAll(): void {
    while (this.subscriptions.length > 1) {
      this.subscriptions.pop()?.unsubscribe();
    }
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach((subscription) => subscription.unsubscribe());
  }

  private addLogEntry(entry: MqttDemoLogEntry): void {
    this.eventLog = [entry, ...this.eventLog].slice(0, 10);
  }
}

