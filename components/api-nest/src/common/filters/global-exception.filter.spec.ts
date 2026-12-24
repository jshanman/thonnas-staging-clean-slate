import { Test, TestingModule } from '@nestjs/testing';
import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { GlobalExceptionFilter } from './global-exception.filter';

describe('GlobalExceptionFilter', () => {
  let filter: GlobalExceptionFilter;
  let mockRequest: any;
  let mockResponse: any;
  let mockArgumentsHost: ArgumentsHost;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GlobalExceptionFilter],
    }).compile();

    filter = module.get<GlobalExceptionFilter>(GlobalExceptionFilter);

    mockRequest = {
      url: '/api/v1/test',
      method: 'GET',
      headers: {
        'x-request-id': 'test-request-id',
      },
    };

    mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };

    mockArgumentsHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue(mockRequest),
        getResponse: jest.fn().mockReturnValue(mockResponse),
      }),
    } as unknown as ArgumentsHost;
  });

  it('should be defined', () => {
    expect(filter).toBeDefined();
  });

  describe('catch', () => {
    it('should handle HttpException correctly', () => {
      const httpException = new HttpException('Bad Request', HttpStatus.BAD_REQUEST);
      
      filter.catch(httpException, mockArgumentsHost);

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
      expect(mockResponse.json).toHaveBeenCalledWith({
        success: false,
        error: {
          code: 'HTTP_ERROR',
          message: 'Bad Request',
          details: {
            timestamp: expect.any(String),
            path: '/api/v1/test',
            method: 'GET',
          },
        },
        meta: {
          timestamp: expect.any(Date),
          requestId: 'test-request-id',
        },
      });
    });

    it('should handle HttpException with custom response', () => {
      const customResponse = {
        message: 'Validation failed',
        code: 'VALIDATION_ERROR',
        errors: ['Email is required'],
      };
      const httpException = new HttpException(customResponse, HttpStatus.BAD_REQUEST);
      
      filter.catch(httpException, mockArgumentsHost);

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
      expect(mockResponse.json).toHaveBeenCalledWith({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: {
            timestamp: expect.any(String),
            path: '/api/v1/test',
            method: 'GET',
          },
        },
        meta: {
          timestamp: expect.any(Date),
          requestId: 'test-request-id',
        },
      });
    });

    it('should handle generic Error correctly', () => {
      const genericError = new Error('Something went wrong');
      
      filter.catch(genericError, mockArgumentsHost);

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(mockResponse.json).toHaveBeenCalledWith({
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
          details: {
            timestamp: expect.any(String),
            path: '/api/v1/test',
            method: 'GET',
          },
        },
        meta: {
          timestamp: expect.any(Date),
          requestId: 'test-request-id',
        },
      });
    });

    it('should handle unknown exception correctly', () => {
      const unknownException = 'String error';
      
      filter.catch(unknownException, mockArgumentsHost);

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(mockResponse.json).toHaveBeenCalledWith({
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
          details: {
            timestamp: expect.any(String),
            path: '/api/v1/test',
            method: 'GET',
          },
        },
        meta: {
          timestamp: expect.any(Date),
          requestId: 'test-request-id',
        },
      });
    });

    it('should handle request without x-request-id header', () => {
      mockRequest.headers = {};
      const httpException = new HttpException('Bad Request', HttpStatus.BAD_REQUEST);
      
      filter.catch(httpException, mockArgumentsHost);

      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          meta: {
            timestamp: expect.any(Date),
            requestId: undefined,
          },
        })
      );
    });
  });
});





