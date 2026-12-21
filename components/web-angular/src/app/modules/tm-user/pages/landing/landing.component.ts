import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { AuthService } from '../../auth';
import { User } from '../../entities/user/model/user.model';

@Component({
  selector: 'app-tm-user-landing',
  standalone: true,
  imports: [CommonModule, RouterModule, ModuleListLinkComponent],
  templateUrl: './landing.component.html',
  styleUrls: ['./landing.component.scss']
})
export class LandingComponent implements OnInit, OnDestroy {
  currentUser: User | null = null;
  isLoadingUser = true;
  private readonly destroy$ = new Subject<void>();

  constructor(private authService: AuthService) {}

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntil(this.destroy$))
      .subscribe((user) => {
        this.currentUser = user;
      });

    this.authService.isUserLoading$
      .pipe(takeUntil(this.destroy$))
      .subscribe((isLoading) => {
        this.isLoadingUser = isLoading;
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
}

