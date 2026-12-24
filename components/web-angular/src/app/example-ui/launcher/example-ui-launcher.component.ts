import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterModule } from '@angular/router';

import { ExampleUiCatalogService } from '../example-ui-catalog.service';

// @intent Render installed example UI entries without module knowledge.
@Component({
  selector: 'app-example-ui-launcher',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './example-ui-launcher.component.html',
  styleUrl: './example-ui-launcher.component.scss'
})
export class ExampleUiLauncherComponent {
  readonly entries$ = inject(ExampleUiCatalogService).getEntriesObservable();
}

