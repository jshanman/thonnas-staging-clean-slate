import { AsyncPipe, CommonModule } from '@angular/common';
import { Component } from '@angular/core';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { UserCountService } from '../../entities/user-count/api/user-count.service';
import { UserCountComponent } from '../../widgets/user-count-widget/user-count.component';

// @intent Demonstrate the live user count widget and event diagnostics.
@Component({
  selector: 'tm-user-count-demo',
  standalone: true,
  imports: [CommonModule, AsyncPipe, UserCountComponent, ModuleListLinkComponent],
  templateUrl: './user-count-demo.component.html',
  styleUrl: './user-count-demo.component.scss'
})
export class UserCountDemoComponent {
  readonly userCount$ = this.userCountService.userCount$;
  readonly connectionState$ = this.userCountService.connectionState$;

  constructor(private readonly userCountService: UserCountService) {}

  get eventLog() {
    return this.userCountService.getEventLog().slice(-10).reverse();
  }

  get stats() {
    return this.userCountService.getProcessingStats();
  }

  refresh(): void {
    this.userCountService.refreshUserCount();
  }
}

