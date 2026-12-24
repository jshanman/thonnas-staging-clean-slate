import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

// @intent Provide a reusable link back to the starter module list.
@Component({
  selector: 'app-module-list-link',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './module-list-link.component.html',
  styleUrl: './module-list-link.component.scss'
})
export class ModuleListLinkComponent {}

