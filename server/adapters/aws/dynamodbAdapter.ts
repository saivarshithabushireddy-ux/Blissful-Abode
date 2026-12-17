import { env, isAwsDynamoConfigured } from '../../config/env.ts';

/**
 * AWS DynamoDB Table Blueprint & Adapter Interface
 * Mirrors the relational entities in SQLite so the backend service layer
 * can switch to DynamoDB in AWS Lambda / ECS deployments by installing
 * @aws-sdk/client-dynamodb and @aws-sdk/lib-dynamodb and setting APP_CLOUD_PROVIDER=aws.
 */
export const DYNAMODB_TABLES = {
  users: `${env.dynamoTablePrefix}users`,
  roomCategories: `${env.dynamoTablePrefix}room_categories`,
  rooms: `${env.dynamoTablePrefix}rooms`,
  bookings: `${env.dynamoTablePrefix}bookings`,
  payments: `${env.dynamoTablePrefix}payments`,
  reviews: `${env.dynamoTablePrefix}reviews`,
  maintenance: `${env.dynamoTablePrefix}maintenance_records`,
  auditLogs: `${env.dynamoTablePrefix}audit_logs`,
} as const;

export function getDynamoDbDeploymentBlueprint() {
  return {
    enabled: isAwsDynamoConfigured(),
    region: env.awsRegion,
    tables: [
      {
        tableName: DYNAMODB_TABLES.users,
        partitionKey: 'id',
        gsi: ['email-index (PK: email)', 'role-index (PK: role)'],
      },
      {
        tableName: DYNAMODB_TABLES.roomCategories,
        partitionKey: 'id',
        gsi: ['slug-index (PK: slug)'],
      },
      {
        tableName: DYNAMODB_TABLES.rooms,
        partitionKey: 'id',
        gsi: ['room_number-index (PK: room_number)', 'category_id-index (PK: category_id)'],
      },
      {
        tableName: DYNAMODB_TABLES.bookings,
        partitionKey: 'id',
        gsi: [
          'booking_code-index (PK: booking_code)',
          'customer_id-index (PK: customer_id, SK: created_at)',
          'category_dates-index (PK: category_id, SK: check_in_date)',
        ],
        concurrencyStrategy: 'TransactWriteItems with conditional inventory lock item per category+date',
      },
      {
        tableName: DYNAMODB_TABLES.payments,
        partitionKey: 'id',
        gsi: ['gateway_order_id-index (PK: gateway_order_id)', 'booking_id-index (PK: booking_id)'],
      },
      {
        tableName: DYNAMODB_TABLES.reviews,
        partitionKey: 'id',
        gsi: ['category_id-index (PK: category_id, SK: created_at)'],
      },
      {
        tableName: DYNAMODB_TABLES.auditLogs,
        partitionKey: 'id',
        gsi: ['created_at-index (PK: day_bucket, SK: created_at)'],
      },
    ],
  };
}
