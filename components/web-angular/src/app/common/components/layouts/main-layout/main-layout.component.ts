import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { StateService } from '../../../services/state.service';
import { Observable } from 'rxjs';
import { UiState } from '../../../services/state.models';

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './main-layout.component.html',
  styleUrls: ['./main-layout.component.scss']
})
export class MainLayoutComponent implements OnInit {
  uiState$: Observable<UiState>;

  constructor(
    private stateService: StateService,
    private router: Router
  ) {
    this.uiState$ = this.stateService.uiState$;
  }

  ngOnInit(): void {}

  toggleSidebar(): void {
    this.stateService.toggleSidebar();
  }

  logout(): void {
    this.router.navigate(['/']);
  }
}

