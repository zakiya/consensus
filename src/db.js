import { DynamoDBClient, CreateTableCommand } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  TransactWriteCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import crypto from 'node:crypto';

const REGION = process.env.AWS_REGION || 'us-east-1';
const ENDPOINT = process.env.DDB_ENDPOINT || undefined;
const RESPONSES_TABLE = process.env.DDB_TABLE_RESPONSES || 'consensus-responses';
const COUNTERS_TABLE = process.env.DDB_TABLE_COUNTERS || 'consensus-counters';

const clientConfig = { region: REGION };
if (ENDPOINT) {
  clientConfig.endpoint = ENDPOINT;
  clientConfig.credentials = { accessKeyId: 'local', secretAccessKey: 'local' };
}

const raw = new DynamoDBClient(clientConfig);
const ddb = DynamoDBDocumentClient.from(raw, {
  marshallOptions: { removeUndefinedValues: true },
});

export const tableNames = {
  responses: RESPONSES_TABLE,
  counters: COUNTERS_TABLE,
};

export const recordSubmission = async (version, answers) => {
  const submissionId = crypto.randomUUID();
  const submittedAt = new Date().toISOString();

  const counterUpdates = Object.entries(answers).map(([statementId, answer]) => ({
    Update: {
      TableName: COUNTERS_TABLE,
      Key: { version, statementId: Number(statementId) },
      UpdateExpression: 'ADD #ans :one, #total :one',
      ExpressionAttributeNames: { '#ans': answer, '#total': 'total' },
      ExpressionAttributeValues: { ':one': 1 },
    },
  }));

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: RESPONSES_TABLE,
            Item: { version, submissionId, submittedAt, answers },
          },
        },
        ...counterUpdates,
      ],
    }),
  );

  return { submissionId, submittedAt };
};

export const getCounters = async (version) => {
  const counters = new Map();
  let lastKey;
  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: COUNTERS_TABLE,
        KeyConditionExpression: '#v = :v',
        ExpressionAttributeNames: { '#v': 'version' },
        ExpressionAttributeValues: { ':v': version },
        ExclusiveStartKey: lastKey,
      }),
    );
    for (const item of out.Items || []) {
      counters.set(item.statementId, {
        agree: item.agree || 0,
        disagree: item.disagree || 0,
        unsure: item.unsure || 0,
        total: item.total || 0,
      });
    }
    lastKey = out.LastEvaluatedKey;
  } while (lastKey);
  return counters;
};

export const ensureTablesForLocal = async () => {
  if (!ENDPOINT) return;
  const tables = [
    {
      TableName: RESPONSES_TABLE,
      AttributeDefinitions: [
        { AttributeName: 'version', AttributeType: 'S' },
        { AttributeName: 'submissionId', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'version', KeyType: 'HASH' },
        { AttributeName: 'submissionId', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    },
    {
      TableName: COUNTERS_TABLE,
      AttributeDefinitions: [
        { AttributeName: 'version', AttributeType: 'S' },
        { AttributeName: 'statementId', AttributeType: 'N' },
      ],
      KeySchema: [
        { AttributeName: 'version', KeyType: 'HASH' },
        { AttributeName: 'statementId', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    },
  ];
  for (const spec of tables) {
    try {
      await raw.send(new CreateTableCommand(spec));
      console.log(`Created local table ${spec.TableName}`);
    } catch (err) {
      if (err.name !== 'ResourceInUseException') throw err;
    }
  }
};
