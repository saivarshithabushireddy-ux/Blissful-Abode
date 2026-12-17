import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const ephemSessionSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  sessionSecret: process.env.SESSION_SECRET?.trim() || ephemSessionSecret,

  adminEmail: (process.env.ADMIN_EMAIL || 'saivarshithabushireddy@gmail.com').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD?.trim() || '',

  razorpayKeyId: process.env.RAZORPAY_KEY_ID?.trim() || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '',

  cloudProvider: (process.env.APP_CLOUD_PROVIDER === 'aws' ? 'aws' : 'local') as 'local' | 'aws',
  awsRegion: process.env.AWS_REGION?.trim() || 'ap-south-1',
  awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID?.trim() || '',
  awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY?.trim() || '',
  dynamoTablePrefix: process.env.DYNAMODB_TABLE_PREFIX?.trim() || 'blissful_abodes_',
  s3BucketName: process.env.S3_BUCKET_NAME?.trim() || '',
  sesFromEmail: process.env.SES_FROM_EMAIL?.trim() || '',
  cognitoUserPoolId: process.env.COGNITO_USER_POOL_ID?.trim() || '',
  cognitoClientId: process.env.COGNITO_CLIENT_ID?.trim() || '',

  smtpHost: process.env.SMTP_HOST?.trim() || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpUser: process.env.SMTP_USER?.trim() || '',
  smtpPass: process.env.SMTP_PASS?.trim() || '',
  smtpFrom: process.env.SMTP_FROM?.trim() || '',

  hotelContactEmail: process.env.HOTEL_CONTACT_EMAIL?.trim() || 'concierge@blissfulabodes.com',
  hotelContactPhone: process.env.HOTEL_CONTACT_PHONE?.trim() || '+91 80 4112 8900',
  hotelAddress: process.env.HOTEL_ADDRESS?.trim() || '14 Sanctuary Boulevard, Bengaluru 560001',
};

export function isRazorpayConfigured(): boolean {
  return Boolean(env.razorpayKeyId && env.razorpayKeySecret);
}

export function isAwsSesConfigured(): boolean {
  return Boolean(env.awsAccessKeyId && env.awsSecretAccessKey && env.sesFromEmail && env.awsRegion);
}

export function isSmtpConfigured(): boolean {
  return Boolean(env.smtpHost && env.smtpUser && env.smtpPass);
}

export function isAwsS3Configured(): boolean {
  return Boolean(env.awsAccessKeyId && env.awsSecretAccessKey && env.s3BucketName && env.awsRegion);
}

export function isAwsCognitoConfigured(): boolean {
  return Boolean(env.cognitoUserPoolId && env.cognitoClientId && env.awsRegion);
}

export function isAwsDynamoConfigured(): boolean {
  return Boolean(env.cloudProvider === 'aws' && env.awsAccessKeyId && env.awsSecretAccessKey);
}

export function getSupportedPaymentMethods(): Array<'UPI' | 'Debit Card' | 'Credit Card' | 'Netbanking' | 'Wallet'> {
  return ['UPI', 'Debit Card', 'Credit Card', 'Netbanking', 'Wallet'];
}

export function getPublicIntegrationStatus() {
  return {
    cloudProvider: env.cloudProvider,
    razorpayConfigured: isRazorpayConfigured(),
    razorpayWebhookConfigured: Boolean(env.razorpayWebhookSecret),
    sesConfigured: isAwsSesConfigured(),
    smtpConfigured: isSmtpConfigured(),
    s3Configured: isAwsS3Configured(),
    cognitoConfigured: isAwsCognitoConfigured(),
    dynamodbConfigured: isAwsDynamoConfigured(),
    hotelContactEmail: env.hotelContactEmail,
    hotelContactPhone: env.hotelContactPhone,
    hotelAddress: env.hotelAddress,
    supportedPaymentMethods: getSupportedPaymentMethods(),
  };
}
