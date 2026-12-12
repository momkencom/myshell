import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { Response } from "express";

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      res.status(status).json(typeof body === "string" ? { error: body } : body);
      return;
    }

    console.error("Unhandled API error:", exception);
    const message =
      exception instanceof Error ? exception.message : "Internal server error. Please try again later.";
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: message });
  }
}
