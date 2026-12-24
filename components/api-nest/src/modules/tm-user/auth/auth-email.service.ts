import { Inject, Injectable } from '@nestjs/common';
import { I18nService } from 'nestjs-i18n';
import * as path from 'path';
import type { ThonnasEmail, ThonnasEmailSendOptions } from '@thonnas/contracts';
import { TM_USER_EMAIL_IMPL, TM_USER_LOGGER_IMPL } from '../tm-user.tokens';
import type { ThonnasLogger } from '@thonnas/contracts';

/**
 * Auth Email Service
 *
 * Handles authentication-related email logic including password resets
 * and password change confirmations. Builds portable {@link ThonnasEmailSendOptions} and delegates
 * sending to {@link ThonnasEmail}.
 *
 * Templates are stored in the auth module at: `auth/email-templates/`
 */
@Injectable()
export class AuthEmailService {
  private readonly templatesDir = path.join(__dirname, 'email-templates');

  constructor(
    @Inject(TM_USER_EMAIL_IMPL)
    private readonly emailService: ThonnasEmail,
    private readonly i18nService: I18nService,
    @Inject(TM_USER_LOGGER_IMPL)
    private readonly tmLogger: ThonnasLogger,
  ) {}

  /**
   * Send password reset email
   *
   * @param email - Recipient email address
   * @param resetUrl - Password reset URL with token
   * @param locale - User's locale for translations
   */
  async sendPasswordResetEmail(
    email: string,
    resetUrl: string,
    locale: string = 'en'
  ): Promise<void> {
    try {
      const subject = await this.i18nService.translate('tm-user.auth.email.passwordReset.subject', {
        lang: locale,
      });
      const title = await this.i18nService.translate('tm-user.auth.email.passwordReset.title', {
        lang: locale,
      });
      const body = await this.i18nService.translate('tm-user.auth.email.passwordReset.body', {
        lang: locale,
      });
      const button = await this.i18nService.translate('tm-user.auth.email.passwordReset.button', {
        lang: locale,
      });
      const expiry = await this.i18nService.translate('tm-user.auth.email.passwordReset.expiry', {
        lang: locale,
      });
      const ignore = await this.i18nService.translate('tm-user.auth.email.passwordReset.ignore', {
        lang: locale,
      });

      const emailOptions: ThonnasEmailSendOptions = {
        to: email,
        subject,
        template: path.join(this.templatesDir, 'password-reset'),
        context: {
          resetUrl,
          title,
          body,
          button,
          expiry,
          ignore,
        },
      };

      await this.emailService.sendEmail(emailOptions);
      this.tmLogger.info(`Password reset email sent to ${email}`);
    } catch (error) {
      this.tmLogger.error(`Failed to send password reset email to ${email}`, {
        error_message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Send the email verification mail
   *
   * @param email - Recipient email address
   * @param verifyUrl - Verification URL with token
   * @param locale - User's locale for translations
   * @usecase EmailVerification@1.0.0 -- verify an email address (US-62, AC-62.1, AC-64.1)
   * @intent Build and send the verification mail with the translated strings
   */
  async sendVerificationEmail(
    email: string,
    verifyUrl: string,
    locale: string = 'en'
  ): Promise<void> {
    const t = (key: string) =>
      this.i18nService.translate(`tm-user.auth.email.verifyEmail.${key}`, { lang: locale });
    // The address and link are not logged: the link carries the token
    const subject = await t('subject');
    const emailOptions: ThonnasEmailSendOptions = {
      to: email,
      subject,
      template: path.join(this.templatesDir, 'verify-email'),
      context: {
        verifyUrl,
        title: await t('title'),
        body: await t('body'),
        button: await t('button'),
        expiry: await t('expiry'),
        ignore: await t('ignore'),
      },
    };
    await this.emailService.sendEmail(emailOptions);
  }

  /**
   * Send password change confirmation email
   *
   * @param email - Recipient email address
   * @param locale - User's locale for translations
   */
  async sendPasswordChangeConfirmation(
    email: string,
    locale: string = 'en'
  ): Promise<void> {
    try {
      const subject = await this.i18nService.translate('tm-user.auth.email.passwordChanged.subject', {
        lang: locale,
      });
      const title = await this.i18nService.translate('tm-user.auth.email.passwordChanged.title', {
        lang: locale,
      });
      const body = await this.i18nService.translate('tm-user.auth.email.passwordChanged.body', {
        lang: locale,
      });
      const warning = await this.i18nService.translate('tm-user.auth.email.passwordChanged.warning', {
        lang: locale,
      });

      const emailOptions: ThonnasEmailSendOptions = {
        to: email,
        subject,
        template: path.join(this.templatesDir, 'password-changed'),
        context: {
          title,
          body,
          warning,
        },
      };

      await this.emailService.sendEmail(emailOptions);
      this.tmLogger.info(`Password change confirmation sent to ${email}`);
    } catch (error) {
      this.tmLogger.error(`Failed to send password change confirmation to ${email}`, {
        error_message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}

