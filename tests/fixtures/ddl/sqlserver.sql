-- SQL Server 2022 (가상 스키마)
CREATE TABLE [dbo].[Invoices](
	[InvoiceId] [bigint] IDENTITY(1,1) NOT NULL,
	[InvoiceNo] [nvarchar](30) NOT NULL,
	[Memo] [nvarchar](max) NULL,
	[Total] [money] NOT NULL,
	[Paid] [bit] NOT NULL DEFAULT ((0)),
	[IssuedAt] [datetime2](7) NOT NULL DEFAULT (sysdatetime()),
	[DueAt] [datetimeoffset](7) NULL,
	[RowGuid] [uniqueidentifier] NOT NULL DEFAULT (newid()),
 CONSTRAINT [PK_Invoices] PRIMARY KEY CLUSTERED ([InvoiceId] ASC)
) ON [PRIMARY]
GO
