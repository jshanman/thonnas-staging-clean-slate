import { Test, TestingModule } from '@nestjs/testing';
import { I18nService } from 'nestjs-i18n';
import * as path from 'path';
import { AuthEmailService } from './auth-email.service';
import { TM_USER_EMAIL_IMPL, TM_USER_LOGGER_IMPL } from '../tm-user.tokens';
import type { ThonnasEmail } from '@thonnas/contracts';

describe('AuthEmailService', () => {
  let service: AuthEmailService;
  let emailService: jest.Mocked<ThonnasEmail>;
  let i18nService: { translate: jest.Mock<Promise<string>, any[]> };

  beforeEach(async () => {
    const mockEmailService = {
      sendEmail: jest.fn(),
    };

    const mockI18nService = {
      translate: jest.fn<Promise<string>, any[]>().mockResolvedValue(''),
    };

    const mockThonnasLogger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthEmailService,
        { provide: TM_USER_EMAIL_IMPL, useValue: mockEmailService },
        { provide: I18nService, useValue: mockI18nService },
        { provide: TM_USER_LOGGER_IMPL, useValue: mockThonnasLogger },
      ],
    }).compile();

    service = module.get<AuthEmailService>(AuthEmailService);
    emailService = module.get(TM_USER_EMAIL_IMPL) as jest.Mocked<ThonnasEmail>;
    i18nService = module.get(I18nService) as { translate: jest.Mock<Promise<string>, any[]> };
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('sendPasswordResetEmail', () => {
    it('should send password reset email with correct parameters', async () => {
      const email = 'user@example.com';
      const resetUrl = 'http://localhost:4200/auth/reset-password?token=abc123';
      const locale = 'en';
      const subject = 'Password Reset Request';
      const title = 'Password Reset';
      const body = 'You requested a password reset...';
      const button = 'Reset Password';
      const expiry = 'This link expires in 1 hour.';
      const ignore = 'If you didn\'t request this...';

      i18nService.translate.mockImplementation((key) => {
        const translations: Record<string, string> = {
          'tm-user.auth.email.passwordReset.subject': subject,
          'tm-user.auth.email.passwordReset.title': title,
          'tm-user.auth.email.passwordReset.body': body,
          'tm-user.auth.email.passwordReset.button': button,
          'tm-user.auth.email.passwordReset.expiry': expiry,
          'tm-user.auth.email.passwordReset.ignore': ignore,
        };
        return Promise.resolve(translations[key as string]);
      });
      emailService.sendEmail.mockResolvedValue(undefined);

      await service.sendPasswordResetEmail(email, resetUrl, locale);

      const expectedTemplatePath = path.join(__dirname, 'email-templates', 'password-reset');
      expect(emailService.sendEmail).toHaveBeenCalledWith({
        to: email,
        subject,
        template: expectedTemplatePath,
        context: {
          resetUrl,
          title,
          body,
          button,
          expiry,
          ignore,
        },
      });
    });

    it('should use default locale if not provided', async () => {
      const email = 'user@example.com';
      const resetUrl = 'http://localhost:4200/auth/reset-password?token=abc123';

      i18nService.translate.mockResolvedValue('Password Reset Request');
      emailService.sendEmail.mockResolvedValue(undefined);

      await service.sendPasswordResetEmail(email, resetUrl);

      expect(i18nService.translate).toHaveBeenCalledWith('tm-user.auth.email.passwordReset.subject', {
        lang: 'en',
      });
    });

    it('should throw error if email sending fails', async () => {
      const email = 'user@example.com';
      const resetUrl = 'http://localhost:4200/auth/reset-password?token=abc123';
      const error = new Error('SMTP connection failed');

      i18nService.translate.mockResolvedValue('Password Reset Request');
      emailService.sendEmail.mockRejectedValue(error);

      await expect(service.sendPasswordResetEmail(email, resetUrl)).rejects.toThrow(error);
    });

    it('should support different locales', async () => {
      const email = 'user@example.com';
      const resetUrl = 'http://localhost:4200/auth/reset-password?token=abc123';
      const locale = 'es';

      i18nService.translate.mockResolvedValue('Restablecimiento de contraseña');
      emailService.sendEmail.mockResolvedValue(undefined);

      await service.sendPasswordResetEmail(email, resetUrl, locale);

      expect(i18nService.translate).toHaveBeenCalledWith('tm-user.auth.email.passwordReset.subject', {
        lang: locale,
      });
    });
  });

  describe('sendPasswordChangeConfirmation', () => {
    it('should send password change confirmation email', async () => {
      const email = 'user@example.com';
      const locale = 'en';
      const subject = 'Password Changed Successfully';
      const title = 'Password Changed';
      const body = 'Your password has been changed successfully.';
      const warning = 'If you didn\'t make this change...';

      i18nService.translate.mockImplementation((key) => {
        const translations: Record<string, string> = {
          'tm-user.auth.email.passwordChanged.subject': subject,
          'tm-user.auth.email.passwordChanged.title': title,
          'tm-user.auth.email.passwordChanged.body': body,
          'tm-user.auth.email.passwordChanged.warning': warning,
        };
        return Promise.resolve(translations[key as string]);
      });
      emailService.sendEmail.mockResolvedValue(undefined);

      await service.sendPasswordChangeConfirmation(email, locale);

      const expectedTemplatePath = path.join(__dirname, 'email-templates', 'password-changed');
      expect(emailService.sendEmail).toHaveBeenCalledWith({
        to: email,
        subject,
        template: expectedTemplatePath,
        context: {
          title,
          body,
          warning,
        },
      });
    });

    it('should use default locale if not provided', async () => {
      const email = 'user@example.com';

      i18nService.translate.mockResolvedValue('Password Changed Successfully');
      emailService.sendEmail.mockResolvedValue(undefined);

      await service.sendPasswordChangeConfirmation(email);

      expect(i18nService.translate).toHaveBeenCalledWith('tm-user.auth.email.passwordChanged.subject', {
        lang: 'en',
      });
    });

    it('should throw error if email sending fails', async () => {
      const email = 'user@example.com';
      const error = new Error('Email service unavailable');

      i18nService.translate.mockResolvedValue('Password Changed Successfully');
      emailService.sendEmail.mockRejectedValue(error);

      await expect(service.sendPasswordChangeConfirmation(email)).rejects.toThrow(error);
    });

    it('should support different locales', async () => {
      const email = 'user@example.com';
      const locale = 'fr';

      i18nService.translate.mockResolvedValue('Mot de passe changé avec succès');
      emailService.sendEmail.mockResolvedValue(undefined);

      await service.sendPasswordChangeConfirmation(email, locale);

      expect(i18nService.translate).toHaveBeenCalledWith('tm-user.auth.email.passwordChanged.subject', {
        lang: locale,
      });
    });
  });

  describe('sendVerificationEmail', () => {
    it('sends the verify-email template with translated strings and the link', async () => {
      i18nService.translate.mockImplementation(async (key: string) => `T:${key}`);
      await service.sendVerificationEmail('user@example.com', 'http://web/auth/verify-email?token=abc', 'en');
      expect(i18nService.translate).toHaveBeenCalledWith('tm-user.auth.email.verifyEmail.subject', { lang: 'en' });
      const sent = emailService.sendEmail.mock.calls[0][0];
      expect(sent.to).toBe('user@example.com');
      expect(sent.subject).toBe('T:tm-user.auth.email.verifyEmail.subject');
      expect(sent.template).toBe(path.join(__dirname, 'email-templates', 'verify-email'));
      expect(sent.context).toMatchObject({
        verifyUrl: 'http://web/auth/verify-email?token=abc',
        title: 'T:tm-user.auth.email.verifyEmail.title',
        button: 'T:tm-user.auth.email.verifyEmail.button',
      });
    });

    it('lets a send failure reach the caller', async () => {
      emailService.sendEmail.mockRejectedValueOnce(new Error('smtp down'));
      await expect(service.sendVerificationEmail('user@example.com', 'http://x', 'en')).rejects.toThrow('smtp down');
    });
  });
});


